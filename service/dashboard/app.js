// Stored content is untrusted. Only construct text nodes and explicit, validated links.
const $ = selector => document.querySelector(selector);
const el = (tag, cls, ...children) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children.filter(child => child != null));
  return node;
};
const button = (label, action, cls) => {
  const node = el('button', cls, label);
  node.onclick = action;
  return node;
};
const sub = text => el('p', 'muted', text);
const num = n => Number.isFinite(n) ? n.toLocaleString('en-US') : 'Unknown';
const duration = ms => {
  if (ms == null) return 'Unknown';
  if (ms < 1000) return ms + ' ms';
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':');
};
function stamp(at) {
  return at && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString().slice(0, 19).replace('T', ' ') : 'Unknown';
}
function time(at) {
  const [day, clock] = stamp(at).split(' ');
  return el('span', 'time', clock || day, clock && el('small', '', day));
}
function table(name, headings, rows) {
  const body = el('tbody');
  for (const cells of rows) body.append(el('tr', '', ...cells.map(c => el('td', '', c ?? 'Unknown'))));
  const grid = el('table', '', el('thead', '', el('tr', '', ...headings.map(h => el('th', '', h)))), body);
  grid.setAttribute('aria-label', name);
  return el('div', 'scroll', grid);
}
function github(task, repo, commit = false) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some(s => s === '.' || s === '..')) return null;
  const pr = task.pr_url?.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d{0,8})$/);
  const a = el('a', 'external');
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  const root = 'https://github.com/' + repo;
  if (commit && /^[a-f0-9]{40}$/i.test(task.head_sha)) {
    a.href = root + '/commit/' + task.head_sha;
    a.textContent = task.head_sha;
  } else if (!commit && pr && pr[1].toLowerCase() === repo.toLowerCase()) {
    a.href = root + '/pull/' + pr[2];
    a.textContent = '#' + pr[2];
  } else return null;
  return a;
}
const states = new Map([
  ['', 'All states'], ['open', 'Open'], ['published', 'Published'], ['ready', 'Ready'],
  ['merged', 'Merged'], ['local-complete', 'Local complete'], ['completed', 'Completed'],
  ['blocked', 'Blocked'], ['cancelled', 'Cancelled'], ['failed', 'Failed'], ['unknown', 'Unknown'],
]);
for (const [value, label] of states) $('#state').add(new Option(label, value));
function statusOf(t, now) {
  const danger = t.failed || ['failed', 'blocked', 'cancelled'].includes(t.state);
  const stale = t.state === 'open' && Date.parse(now) - Date.parse(t.latest_at) >= 900000;
  const review = ['published', 'ready'].includes(t.state);
  const tone = danger ? 'bad' : stale ? 'warn' : review ? 'review' :
    ['completed', 'merged', 'local-complete'].includes(t.state) ? 'good' : '';
  return el('div', 'state', el('span', 'badge ' + tone, states.get(t.state) || 'Unknown'),
    t.failed && !['blocked', 'cancelled', 'failed'].includes(t.state) ? el('small', 'bad', 'Last event failed') : null,
    stale ? el('small', 'amber', 'Possibly stale') : review ? el('small', 'blue', 'Review pending') : null);
}
function projectName(key) {
  return key[0].toUpperCase() + key.slice(1);
}
function projectLabel(key) {
  const color = [...key].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 5;
  return el('span', 'project', el('b', 'icon c' + color, key[0].toUpperCase()), projectName(key));
}

const form = $('#filters'), content = $('#content'), dialog = $('#evidence');
const fields = ['task', 'pr', 'state', 'since', 'until'];
let request, timer, reading, selection;
history.scrollRestoration = 'manual';

// Keep filters, page cursors and scroll only in this tab's navigation state.
// The fragment alone is enough to open the selected project and audit on another device.
function taskLink(t) {
  const a = el('a', 'task', t.task_id || t.audit_id);
  a.href = '#' + new URLSearchParams({ project: t.project, id: t.audit_id });
  a.title = t.audit_id;
  a.onclick = event => {
    if (event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    history.replaceState({ ...history.state, y: scrollY, x: $('.feed .scroll').scrollLeft }, '');
    history.pushState({ list: history.state }, '', a.href);
    navigate();
  };
  return a;
}
$('#back').onclick = event => {
  event.preventDefault();
  if (history.state?.list) history.back();
  else {
    history.replaceState({}, '', '/');
    navigate();
  }
};
function navigate() {
  const hash = new URLSearchParams(location.hash.slice(1));
  selection = hash.has('id') ? { project: hash.get('project') || '', id: hash.get('id') } : null;
  if (dialog.open) dialog.close();
  content.replaceChildren();
  $('#browse').hidden = $('h1').hidden = Boolean(selection);
  $('#back').hidden = !selection;
  if (selection && (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(selection.project) || selection.project.length > 100 ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(selection.id))) {
    clearTimeout(timer);
    request?.abort();
    request = null;
    $('#refresh').disabled = true;
    showError({ status: 400 });
    return;
  }
  if (!selection) {
    for (const name of fields) $('#' + name).value = history.state?.filters?.[name] || '';
    validateDates();
    $('#projects').replaceChildren();
  }
  (selection ? $('#back') : $('h1')).focus({ preventScroll: true });
  refresh({ restore: true });
}
window.onpopstate = navigate;

function validateDates() {
  const { since, until } = form.elements;
  until.setCustomValidity(since.value && until.value && since.value > until.value ? 'Choose an end date on or after the start date.' : '');
}
form.oninput = validateDates;
function filter(project) {
  if (!form.reportValidity()) return;
  const filters = project ? { project } : {};
  for (const name of fields) if ($('#' + name).value) filters[name] = $('#' + name).value;
  history.replaceState({ filters }, '');
  refresh();
}
form.onsubmit = event => {
  event.preventDefault();
  filter(history.state?.filters?.project);
};
form.onreset = () => {
  history.replaceState({}, '');
  queueMicrotask(navigate);
};
function listParams(state, restore) {
  const args = { ...state.filters };
  if (args.since) args.since += 'T00:00:00.000Z';
  // The "through" date is inclusive in the form. SQL uses an exclusive upper bound.
  if (args.until) args.until = new Date(Date.parse(args.until) + 86400000).toISOString();
  if (restore && state.cursor) args.cursor = state.cursor;
  else if (state.page) args.page = state.page;
  return args;
}
function pageTo(cursor, page) {
  history.replaceState({ filters: history.state.filters, cursor, page }, '');
  refresh({ restore: true });
}
function renderList(data) {
  const { filters = {} } = history.state;
  const projects = $('#projects');
  projects.replaceChildren();
  for (const { key } of [{ key: '' }, ...data.projects]) {
    const b = button(key ? projectName(key) : 'All projects', () => filter(key));
    b.setAttribute('aria-pressed', (filters.project || '') === key);
    projects.append(b);
  }
  const rows = data.items.map(t => [projectLabel(t.project), taskLink(t),
    el('div', '', t.latest_type ?? 'Unknown', t.stage && el('small', '', t.stage)),
    statusOf(t, data.as_of), time(t.latest_at), time(t.last_ingested_at), github(t, t.repo) ?? '—']);
  const panel = el('section', 'feed panel');
  panel.append(el('div', 'bar pad', el('h2', '', 'Tasks ', el('span', 'count', num(data.total))),
    el('span', 'muted', 'Newest activity first · UTC')));
  if (data.truncated) panel.append(el('p', 'note', 'Only the first 5,000 matches are available. Narrow your filters to see older tasks.'));
  if (rows.length) {
    const back = button('← Previous', () => pageTo(data.previous_cursor, data.page - 1));
    const next = button('Next →', () => pageTo(data.next_cursor, data.page + 1));
    back.disabled = !data.previous_cursor;
    next.disabled = !data.next_cursor;
    panel.append(table('Activity', ['Project', 'Task', 'Last event / stage', 'Recorded state', 'Last activity', 'Server receipt', 'PR'], rows),
      el('div', 'bar pager pad', 'Page ' + data.page, el('div', 'actions', back, next)));
  } else panel.append(el('div', 'empty', el('h3', '', 'No matching tasks'), sub('Try another project or clear the filters.')));
  content.replaceChildren(panel);
}

function revision(ref) {
  const b = button(ref.path + ' · r' + ref.revision, () => evidence(ref), 'link');
  b.title = 'SHA-256 ' + ref.sha256;
  return b;
}
async function evidence(ref, after = 0) {
  reading?.abort();
  const current = reading = new AbortController();
  const pre = $('pre'), more = $('#more');
  more.hidden = true;
  if (!after) {
    clearTimeout(timer);
    $('#reference').textContent = ref.path + ' · r' + ref.revision;
    pre.textContent = 'Reading evidence…';
    dialog.showModal();
  }
  try {
    const data = await get('evidence', { ...selection, path: ref.path, revision: ref.revision, after }, current);
    if (reading !== current || !dialog.open) return;
    if (after) pre.append(data.text);
    else pre.textContent = data.text;
    if (data.next_after !== null) {
      more.hidden = false;
      more.onclick = () => evidence(ref, data.next_after);
    }
  } catch (error) {
    if (reading !== current || !dialog.open) return;
    if (error.status === 404 || error.status === 422) pre.textContent = 'This revision is unavailable.';
    else {
      dialog.close();
      showError(error);
    }
  }
}
$('#close').onclick = () => dialog.close();
dialog.onclose = () => {
  reading?.abort();
  reading = null;
  $('#more').onclick = null;
  $('#reference').textContent = $('pre').textContent = '';
  schedule();
};
function timeline(r) {
  const failed = el('input');
  failed.id = 'failures';
  failed.type = 'checkbox';
  failed.checked = Boolean($('#failures')?.checked);
  const rows = el('div', 'events');
  const render = () => {
    const events = r.timeline.filter(e => !failed.checked || e.failed);
    rows.replaceChildren(...events.map(e => el('div', 'event' + (e.failed ? ' failure' : ''),
      time(e.at),
      el('div', '', el('b', '', e.type || 'Unknown'), e.label && el('span', 'label', e.label),
        e.ref && revision(e.ref)),
      e.sequence && el('small', '', '#' + e.sequence))));
    if (!events.length) rows.append(sub(failed.checked ? 'No failures in these events.' : 'No events recorded.'));
  };
  failed.onchange = render;
  render();
  const docs = el('details', '', el('summary', '', 'Evidence revisions (' + num(r.documents.length) + ')'));
  docs.id = 'revisions';
  docs.open = Boolean($('#revisions')?.open);
  if (r.documents.length) docs.append(table('Evidence revisions', ['Document', 'Received'], r.documents.map(d => [revision(d), time(d.ingested_at)])));
  return el('section', 'panel pad', el('div', 'bar', el('h2', '', 'Timeline'), el('label', '', failed, ' Failures only')), docs, rows);
}
const dimensions = new Map([
  ['by_scope', 'Scope'], ['by_role', 'Agent role'], ['by_model', 'Observed model'], ['by_effort', 'Observed effort'],
]);
const metrics = new Map([
  ['known_tokens', 'Tokens'], ['share_percent', 'Share'], ['requests', 'Requests'], ['duration_ms', 'Summed time'],
  ['input_tokens', 'Input'], ['output_tokens', 'Output'], ['cache_read_tokens', 'Cache read'], ['cache_write_tokens', 'Cache write'],
]);
function groupName(label) {
  if (label === 'worker') return 'Workers';
  if (label === 'unknown_worker') return 'Worker · unknown role';
  if (label === 'other') return 'Other models';
  if (label.startsWith('claude-')) return label;
  const name = label.replace('kordrun:', '').replaceAll('-', ' ');
  return name[0].toUpperCase() + name.slice(1);
}
function measure(row, key) {
  const value = row[key];
  if (key === 'share_percent') {
    if (value === null) return '—';
    const bar = el('progress');
    bar.setAttribute('aria-hidden', 'true');
    bar.max = 100;
    bar.value = value;
    const percent = value > 0 && value < 0.1 ? '<0.1' : value < 100 && value > 99.9 ? '>99.9' :
      value.toLocaleString('en-US', { maximumFractionDigits: 1 });
    return el('span', 'share', bar, percent + '%');
  }
  const missing = row[key + '_unknown'];
  const note = missing ? num(missing) + ' missing' :
    key === 'known_tokens' && value !== null && row.total_tokens === null ? 'Known only' : null;
  const text = key === 'duration_ms' && value !== null ? num(value) + ' ms' : num(value);
  return el('span', '', text, note && el('small', 'amber', note));
}

function claudePanel(a) {
  const section = el('section', 'panel pad');
  section.id = 'claude-usage';
  const picker = el('select'), sort = el('select');
  picker.id = 'claude-dimension';
  sort.id = 'claude-sort';
  for (const [value, title] of dimensions) picker.add(new Option(title, value));
  for (const [key, title] of metrics) sort.add(new Option(title, key));
  // Retain the reader's view across refreshes in the same task.
  picker.value = $('#claude-dimension')?.value ?? 'by_scope';
  sort.value = $('#claude-sort')?.value ?? 'known_tokens';
  let ascending = $('#claude-usage [aria-sort]')?.getAttribute('aria-sort') === 'ascending';
  const order = button('', () => changeSort(sort.value));
  order.id = 'claude-order';
  const heading = el('h2', '', 'Claude usage ', el('span', 'count',
    a.known_tokens === null ? 'Tokens unknown' : num(a.known_tokens) + (a.total_tokens === null ? ' known tokens' : ' tokens')));
  const controls = el('div', 'actions', el('label', '', 'Group by ', picker),
    el('div', 'mobile-sort', el('label', '', 'Sort by ', sort), order));
  section.append(el('div', 'bar', heading, controls));
  const requests = (dimension, label) => a.breakdown[dimension].find(row => row.label === label)?.requests ?? 0;
  const workers = requests('by_scope', 'worker');
  section.append(sub(num(a.requests - requests('by_scope', 'unattributed')) + ' of ' + num(a.requests) +
    ' requests attributed' + (workers ? ' · Role known for ' +
      num(workers - requests('by_role', 'unknown_worker')) + ' of ' + num(workers) + ' worker requests' : '') +
    ' · Request times are summed and can overlap.'));
  if (a.status === 'partial') section.append(el('p', 'note',
    'Partial measurements. Missing counts refer to requests. ' + (a.total_tokens === null
      ? 'Task tokens are incomplete, so shares are unavailable.' : 'Summed time includes measured durations only.')));
  if (a.total_tokens === 0) section.append(sub('Shares are unavailable for a zero token total.'));

  const head = el('tr'), body = el('tbody'), foot = el('tfoot');
  const grid = el('table', '', el('thead', '', head), body, foot);
  grid.setAttribute('aria-label', 'Claude usage');
  section.append(el('div', 'scroll', grid));
  const name = el('th');
  head.append(name);
  for (const [key, title] of metrics) {
    const control = button(title, () => changeSort(key));
    control.id = 'sort-' + key;
    head.append(el('th', '', control));
  }
  function line(row, title) {
    const label = el('th', '', title);
    label.scope = 'row';
    const tr = el('tr', '', label);
    for (const [key, text] of metrics) {
      const cell = el('td', '', measure(row, key));
      cell.dataset.metric = text;
      tr.append(cell);
    }
    return tr;
  }
  foot.append(line({ ...a, share_percent: a.total_tokens ? 100 : null }, 'All requests'));
  function changeSort(key) {
    ascending = key === sort.value && !ascending;
    sort.value = key;
    render();
  }
  function render() {
    const key = sort.value;
    name.textContent = dimensions.get(picker.value);
    order.textContent = ascending ? '↑' : '↓';
    order.setAttribute('aria-label', ascending ? 'Sort descending' : 'Sort ascending');
    head.querySelector('[aria-sort]')?.removeAttribute('aria-sort');
    head.querySelector('#sort-' + key).parentElement.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
    const rows = [...a.breakdown[picker.value]].sort((x, y) => {
      if ((x[key] === null) !== (y[key] === null)) return x[key] === null ? 1 : -1;
      return (ascending ? x[key] - y[key] : y[key] - x[key]) || x.label.localeCompare(y.label);
    });
    body.replaceChildren(...rows.map(row => line(row, groupName(row.label))));
  }
  picker.onchange = render;
  sort.onchange = () => { ascending = false; render(); };
  render();
  return section;
}

function usage(c, a) {
  const panel = el('section', 'panel pad', el('h2', '', 'Provider usage'));
  panel.append(el('h3', '', 'Codex · ' + (c?.status ?? 'unknown')));
  if (c) {
    const share = c.coordinator_share == null ? 'Unknown' : (100 * c.coordinator_share).toFixed(1) + '%';
    panel.append(el('b', '', num(c.total_tokens) + ' known tokens'),
      sub('Coordinator share ' + share),
      sub('Pinned turns only · Captured ' + stamp(c.captured_at)),
      sub('Cutoff ' + stamp(c.cutoff_start) + (c.cutoff_start === c.cutoff ? '' : ' – ' + stamp(c.cutoff))),
      sub('Input ' + num(c.input_tokens) + ' · Output ' + num(c.output_tokens)),
      sub('Included subsets · Cached ' + num(c.cached_input_tokens) + ' · Reasoning ' + num(c.reasoning_output_tokens)));
    if (c.issues.length) panel.append(el('p', 'note', c.issues.join(' · ')));
    panel.append(table('Observed settings', ['Role', 'Model / effort', 'Tokens'], c.roles.map(role =>
      [role.role, el('div', '', role.model ?? 'Unknown', el('small', '', role.effort ?? 'Unknown')), num(role.total_tokens)])));
    const settings = el('details', 'settings', el('summary', '', 'Requested settings'),
      table('Requested settings', ['Role', 'Model', 'Effort'], c.requested.map(d => [d.role, d.model, d.effort])));
    settings.open = Boolean($('.settings')?.open);
    panel.append(settings);
  } else panel.append(sub('No valid scoped snapshot available.'));
  if (a?.breakdown) return panel;
  panel.append(el('h3', '', 'Claude · ' + (a?.status ?? 'unknown')));
  if (a) panel.append(el('b', '', num(a.total_tokens) + ' tokens · ' + num(a.requests) + ' requests'),
    sub('Input ' + num(a.input_tokens) + ' · Output ' + num(a.output_tokens)),
    sub('Cache read ' + num(a.cache_read_tokens) + ' · Cache write ' + num(a.cache_write_tokens)),
    sub('Summed request time ' + duration(a.duration_ms)));
  else panel.append(sub('No request totals available.'));
  return panel;
}
function renderReport(r) {
  const t = r.task, gaps = [...t.gaps, ...r.gaps];
  const download = el('a', 'primary', 'Download JSON');
  download.href = '/api/download?' + new URLSearchParams(selection);
  download.id = 'download';
  const info = el('section', 'panel pad info',
    el('div', 'bar', projectLabel(r.project), download),
    el('h2', 'title', t.task_id || t.audit_id),
    el('div', 'actions', statusOf(t, r.as_of), t.stage, github(t, r.repo)),
    sub('Audit ' + t.audit_id));
  if (t.head_sha) info.append(el('p', 'commit', 'Delivery ', github(t, r.repo, true) || t.head_sha));
  if (gaps.length) info.append(el('p', 'note', gaps.join(' ')));
  const facts = [
    ['Last activity · UTC', stamp(t.latest_at)], ['Server receipt · UTC', stamp(t.last_ingested_at)],
    ['Elapsed between records', duration(r.elapsed_ms)], ['Repair rounds', num(r.repair_rounds)],
  ];
  info.append(el('div', 'facts', ...facts.map(([k, v]) => el('div', '', el('small', '', k), el('b', '', v)))));
  const checks = el('section', 'panel pad', el('h2', '', 'Executed checks'), r.checks.length ?
    table('Executed checks', ['Command', 'Runs', 'Failed', 'Time'], r.checks.map(c =>
      [c.command_id, c.runs, el('span', c.failed ? 'bad' : '', c.failed), duration(c.duration_ms)])) :
    sub('No execution details available.'));
  const columns = el('div', 'columns', timeline(r), el('aside', '', checks, usage(r.codex, r.claude)));
  const analytics = r.claude?.breakdown && claudePanel(r.claude);
  content.replaceChildren(info, columns);
  if (analytics) columns.before(analytics);
}

async function get(name, params, controller) {
  const response = await fetch('/api/' + name + '?' + new URLSearchParams(params), {
    signal: controller.signal, cache: 'no-store', mode: 'same-origin', redirect: 'error',
  });
  if (!response.ok) throw Object.assign(new Error(), { status: response.status });
  return response.json();
}
function showError(error) {
  const message = {
    400: 'Invalid request. Check the filters or task link.',
    401: 'Owner access required.',
    403: 'Owner access denied.',
    404: 'Task unavailable. Check your project and audit ID.',
    410: 'This page has expired. Refresh to reload this page with the latest activity.',
    429: 'Too many requests. Refresh again shortly.',
  }[error.status] || 'Unable to reach the central audit. Try refreshing later.';
  if (dialog.open) dialog.close();
  $('#projects').replaceChildren();
  $('#status').textContent = 'Freshness unknown';
  content.replaceChildren(el('p', 'note bad', message));
}
function schedule() {
  clearTimeout(timer);
  const seconds = Number($('#interval').value);
  if ([30, 60].includes(seconds) && !document.hidden && !dialog.open && !$('#refresh').disabled) {
    timer = setTimeout(refresh, seconds * 1000);
  }
}
async function refresh({ restore = false } = {}) {
  clearTimeout(timer);
  request?.abort();
  const current = request = new AbortController();
  const state = history.state ?? {};
  // Navigate within a frozen snapshot. Both refresh modes request a fresh
  // snapshot at the current page, which the server clamps if the list shrinks.
  const top = restore ? state.y || 0 : state.recover?.y;
  $('#refresh').disabled = true;
  $('#status').textContent = 'Refreshing…';
  try {
    const data = await (selection ? get('report', selection, current) : get('activity', listParams(state, restore), current));
    if (current !== request) return;
    const y = top ?? scrollY;
    const x = restore ? state.x : state.recover?.x ?? $('.feed .scroll')?.scrollLeft;
    const focus = document.activeElement?.id;
    if (selection) {
      renderReport(data);
    } else {
      history.replaceState({ filters: state.filters, page: data.page, cursor: data.cursor }, '');
      renderList(data);
      if (x && $('.feed .scroll')) $('.feed .scroll').scrollLeft = x;
    }
    $('#status').textContent = 'As of ' + stamp(data.as_of) + ' UTC';
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
    scrollTo(0, y);
  } catch (error) {
    if (current === request) {
      showError(error);
      if (error.status === 410) {
        const { filters, page, x, y } = state;
        history.replaceState({ filters, page, recover: { x, y } }, '');
      }
    }
  } finally {
    if (current === request) {
      $('#refresh').disabled = false;
      schedule();
    }
  }
}
$('#refresh').onclick = () => refresh();
$('#interval').onchange = schedule;
document.addEventListener('visibilitychange', schedule);
window.onpageshow = event => { if (event.persisted) navigate(); };
navigate();
