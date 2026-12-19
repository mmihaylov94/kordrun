// This function is served as a standalone browser script. No HTML from the
// audit is parsed. The only external link targets are validated GitHub URLs.
export function dashboard() {
  const $ = selector => document.querySelector(selector);
  const el = (tag, cls, ...children) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...children.filter(child => child != null));
    return node;
  };
  const button = (text, action, cls) => {
    const node = el('button', cls, text);
    node.onclick = action;
    return node;
  };
  const sub = text => el('p', 'sub', text);
  const small = text => el('small', '', text);
  const stamp = at => at ? at.slice(0, 19).replace('T', ' ') : 'Unknown';
  const num = n => Number.isFinite(n) ? n.toLocaleString('en-US') : 'Unknown';
  const duration = ms => {
    if (ms == null) return 'Unknown';
    if (ms < 1000) return ms + ' ms';
    const seconds = Math.floor(ms / 1000);
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(n => String(n).padStart(2, '0')).join(':');
  };
  const badge = state => {
    const tone = ['failed', 'blocked', 'cancelled'].includes(state) ? 'bad' :
      ['open', 'unknown', 'partial', 'unavailable'].includes(state) ? 'warn' : 'good';
    return el('span', 'pill ' + tone, state);
  };
  const note = gaps => gaps.length ? el('p', 'note warn', gaps.join(' ')) : null;
  const stats = items => el('div', 'stats', ...items.map(([name, value]) => el('div', '', small(name), el('b', '', value))));
  function table(name, headings, rows) {
    const body = el('tbody');
    for (const cells of rows) body.append(el('tr', '', ...cells.map(c => el('td', '', c ?? 'Unknown'))));
    const grid = el('table', '', el('thead', '', el('tr', '', ...headings.map(h => el('th', '', h)))), body);
    grid.setAttribute('aria-label', name);
    return el('div', 'scroll', grid);
  }

  const messages = new Map([
    ['access', 'Review access denied or missing. Check the project and client key.'],
    ['missing', 'Evidence unavailable. Refresh to check the latest revisions.'],
    ['busy', 'Too many requests. Refresh again shortly.'],
    ['invalid', 'Invalid query or incomplete server response. Check filters and refresh.'],
    ['unavailable', 'Server unavailable. Freshness unknown. Check the viewer and audit connection.'],
  ]);
  async function get(op, params) {
    const response = await fetch('/api/' + op + '?' + new URLSearchParams(params), {
      headers: { 'X-Kordrun': 'monitor' }, mode: 'same-origin', credentials: 'omit', redirect: 'error',
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  }

  let selected = null, report = null, page = null, filters = {}, offsets = [0];
  let failures = false, generation = 0, timer;
  const dialog = $('dialog');
  function schedule() {
    clearTimeout(timer);
    const seconds = Number($('#interval').value);
    if ([30, 60].includes(seconds) && !document.hidden && !dialog.open && !$('#refresh').disabled) {
      timer = setTimeout(refresh, seconds * 1000);
    }
  }

  function showError(error) {
    const text = messages.get(error.message) || messages.get('unavailable');
    const target = selected ? $('#report') : $('#list');
    page = report = null;
    $('#download').disabled = true;
    $('#status').textContent = 'Refresh failed · Freshness unknown';
    if (error.message === 'access') {
      selected = null;
      $('#detail').hidden = true;
      $('#browse').hidden = false;
      $('#report').replaceChildren();
      $('#list').replaceChildren(el('p', 'note bad', text));
    } else target.replaceChildren(el('p', 'note bad', text));
  }

  async function refresh() {
    const current = ++generation;
    clearTimeout(timer);
    $('#refresh').disabled = $('#download').disabled = true;
    $('#status').textContent = 'Reading central audit…';
    try {
      const data = await (selected ? get('report', { id: selected }) : get('list', { ...filters, after: offsets.at(-1) }));
      if (current !== generation) return;
      $('#status').textContent = 'Server observation · ' + stamp(data.as_of) + ' UTC';
      $('#project').textContent = data.project + '  /  ' + data.repo;
      if (selected) {
        report = data;
        renderReport();
        $('#download').disabled = false;
      } else {
        page = data;
        renderList();
      }
    } catch (error) {
      if (current === generation) showError(error);
    } finally {
      if (current === generation) {
        $('#refresh').disabled = false;
        schedule();
      }
    }
  }

  function openTask(id) {
    selected = id;
    page = report = null;
    failures = false;
    $('#list').replaceChildren();
    $('#report').replaceChildren();
    $('#detail').hidden = !id;
    $('#browse').hidden = !!id;
    (id ? $('#back') : $('#browse h1')).focus();
    refresh();
  }

  function github(t, repo) {
    const links = el('div', 'links');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some(s => s === '.' || s === '..')) return links;
    const link = (path, label) => {
      const a = el('a', '', label);
      a.href = 'https://github.com/' + repo + '/' + path;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      return a;
    };
    const number = t.pr_url?.match(/\/pull\/([1-9]\d*)$/)?.[1];
    if (number) links.append(link('pull/' + number, 'PR #' + number));
    if (/^[a-f0-9]{40}$/i.test(t.head_sha)) {
      const a = link('commit/' + t.head_sha, t.head_sha.slice(0, 9));
      a.title = 'Recorded source SHA ' + t.head_sha;
      links.append(a);
    }
    return links;
  }

  function age(at, now) {
    const mins = Math.floor((Date.parse(now) - Date.parse(at)) / 60000);
    if (!Number.isFinite(mins) || mins < 0) return 'Age unknown';
    if (mins < 1) return 'Under 1 min ago';
    if (mins < 60) return mins + ' min ago';
    return mins < 1440 ? Math.floor(mins / 60) + ' h ago' : Math.floor(mins / 1440) + ' days ago';
  }
  function activity(t, now) {
    const stale = t.state === 'open' && Date.parse(now) - Date.parse(t.latest_at) >= 900000;
    return el('div', '', t.latest_type ?? 'Unknown', ' · ', age(t.latest_at, now),
      small(stamp(t.latest_at)), stale ? el('span', 'pill warn', 'May be stale') : null);
  }
  function local(s) {
    if (!s) return small('Unknown');
    const warn = s.blocked || s.rejected || s.pending_revisions || s.outbox_batches || (s.last_category && s.last_category !== 'synced');
    return el('div', '', el('span', warn ? 'pill warn' : '', 'Last attempt · ' + (s.last_category ?? 'Unknown')),
      s.rejected ? ' · Rejected' : null,
      small('Pending revisions ' + num(s.pending_revisions) + ' · Batches ' + num(s.outbox_batches) + ' · Blocked ' + num(s.blocked)),
      small('Observed ' + stamp(s.observed_at)),
      selected ? small('Attempt ' + stamp(s.last_attempt_at) + ' · Success ' + stamp(s.last_success_at)) : null);
  }

  function renderList() {
    const root = $('#list');
    const state = $('#state').value;
    const rows = page.items.filter(t => !state || state === t.state).map(t => [
      el('div', '', button(t.task_id || t.audit_id, () => openTask(t.audit_id), 'link'),
        github(t, page.repo), note(t.gaps)),
      el('div', '', badge(t.state), small(t.stage ?? 'Stage unknown')),
      activity(t, page.as_of),
      el('div', '', age(t.last_ingested_at, page.as_of), small(stamp(t.last_ingested_at))),
      local(t.local),
    ]);
    root.replaceChildren();
    if (page.gaps.length) root.append(note(page.gaps));
    if (rows.length) root.append(table('Newest tasks', ['Task', 'State / stage', 'Latest activity', 'Server receipt', 'Uploads · this machine'], rows));
    else root.append(el('p', 'panel', page.items.length ? 'No matching state on this page.' :
      Object.keys(filters).length || offsets.length > 1 ? 'No matching tasks.' : 'No tasks for this project and repository.'));
    const prev = button('Previous', () => { if (!$('#refresh').disabled) { offsets.pop(); refresh(); } });
    const next = button('Next', () => { if (!$('#refresh').disabled) { offsets.push(page.next_after); refresh(); } });
    prev.disabled = offsets.length === 1;
    next.disabled = page.next_after == null;
    root.append(el('div', 'bar pager', 'Newest first · Page ' + offsets.length, el('div', 'links', prev, next)));
  }

  // Only pinned revisions from this report are selectable. Closing a dialog
  // invalidates any chunk that has not finished arriving.
  let reading = 0;
  async function evidence(ref, after = 0) {
    if ($('#refresh').disabled) return;
    clearTimeout(timer);
    const current = ++reading;
    const pre = $('pre');
    pre.textContent = 'Reading evidence…';
    $('#reference').textContent = ref.path + ' · Revision ' + ref.revision + ' · SHA-256 ' + ref.sha256;
    $('#more').hidden = true;
    if (!dialog.open) dialog.showModal();
    try {
      const data = await get('evidence', { id: selected, path: ref.path, revision: ref.revision, after });
      if (!dialog.open || reading !== current) return;
      pre.textContent = data.text;
      pre.scrollTop = 0;
      pre.focus();
      $('#more').hidden = data.next_after == null;
      $('#more').onclick = () => evidence(ref, data.next_after);
    } catch (error) {
      if (!dialog.open || reading !== current) return;
      if (error.message === 'access') {
        dialog.close();
        showError(error);
      } else pre.textContent = messages.get(error.message) || messages.get('unavailable');
    }
  }

  function revision(ref) {
    const link = button(ref.path + ' · r' + ref.revision, () => evidence(ref), 'link');
    link.title = 'SHA-256 ' + ref.sha256;
    return link;
  }

  function renderTimeline(r) {
    const toggle = el('input');
    toggle.type = 'checkbox';
    toggle.checked = failures;
    const entries = el('div');
    function display() {
      failures = toggle.checked;
      const rows = r.timeline.filter(e => !failures || e.failed).map(e => [
        el('div', 'time', stamp(e.at).replace(' ', '\n'), e.sequence ? small('#' + e.sequence) : null),
        el('div', '', el('b', e.failed ? 'pill bad' : '', e.type ?? 'Unknown'), e.label ? small(e.label) : null,
          e.ref ? revision(e.ref) : null),
      ]);
      entries.replaceChildren(rows.length ? table('Timeline', ['Time · UTC', 'Event and evidence'], rows) :
        sub(failures ? 'No recorded failures in these events.' : 'No recorded events available.'));
    }
    toggle.onchange = display;
    display();
    const documents = el('details', '', el('summary', '', 'Evidence revisions (' + r.documents.length + ')'));
    documents.open = Boolean($('#report details.revisions')?.open);
    documents.className = 'revisions';
    documents.append(table('Evidence revisions', ['Document', 'Received'], r.documents.map(ref => [revision(ref), stamp(ref.ingested_at)])));
    return el('section', 'panel', el('div', 'bar', el('h2', '', 'Timeline'), el('label', '', toggle, ' Failures only')), documents, entries);
  }

  function usage(c, a) {
    const panel = el('section', 'panel', el('h2', '', 'Observed usage'));
    panel.append(el('h3', 'links', 'Codex', badge(c?.status ?? 'unknown')));
    if (!c) panel.append(sub('No valid scoped snapshot available.'));
    else {
      const share = c.coordinator_share == null ? 'Unknown' : (100 * c.coordinator_share).toFixed(1) + '%';
      const { cutoff_start: start, cutoff: end } = c;
      let cutoff = 'Unknown';
      if (start && end) {
        const format = at => start !== end && stamp(start) === stamp(end) ? at.slice(0, 23).replace('T', ' ') : stamp(at);
        const sameDay = start.slice(0, 10) === end.slice(0, 10);
        cutoff = format(start) + (start === end ? '' : ' – ' + format(end).slice(sameDay ? 11 : 0)) + ' UTC';
      }
      panel.append(stats([['Known tokens', num(c.total_tokens)], ['Coordinator share', share]]),
        sub('Pinned turns only · Cutoff ' + cutoff), sub('Captured ' + stamp(c.captured_at)),
        sub('Input ' + num(c.input_tokens) + ' · Output ' + num(c.output_tokens)),
        sub('Included subsets · Cached ' + num(c.cached_input_tokens) + ' · Reasoning ' + num(c.reasoning_output_tokens)));
      if (c.issues.length) panel.append(note(c.issues));
      panel.append(table('Observed thread settings', ['Role', 'Model / effort', 'Tokens'], c.roles.map(role => [
        role.role, el('div', '', role.model ?? 'Unknown', small(role.effort ?? 'Unknown')), num(role.total_tokens),
      ])));
      const settings = el('details', 'settings', el('summary', '', 'Dispatch requests and source'),
        sub('Requested settings may differ from observations. Unknown values may be inherited.'),
        table('Requested settings', ['Role', 'Model', 'Effort'], c.requested.map(d => [d.role, d.model, d.effort])),
        small(c.ref.path + ' · r' + c.ref.revision));
      settings.open = Boolean($('#report .settings')?.open);
      panel.append(settings);
    }
    panel.append(el('h3', 'links', 'Claude', badge(a?.status ?? 'unknown')));
    if (a) panel.append(stats([['Tokens', num(a.total_tokens)], ['Requests', num(a.requests)]]),
      sub('Input ' + num(a.input_tokens) + ' · Output ' + num(a.output_tokens)),
      sub('Cache read ' + num(a.cache_read_tokens) + ' · Cache write ' + num(a.cache_write_tokens)),
      sub('Summed request time ' + duration(a.duration_ms)), sub('Role, model, effort and share unavailable in the request feed.'));
    else panel.append(sub('No observed request totals available.'));
    return panel;
  }

  function renderReport() {
    const r = report, t = r.task;
    const gaps = [...t.gaps, ...r.gaps];
    const header = el('div', '', el('h1', '', t.task_id || t.audit_id),
      el('div', 'links', badge(t.state), t.stage ?? 'Stage unknown', github(t, r.repo)),
      sub('Audit ' + t.audit_id), note(gaps));
    const metrics = stats([['Record span', duration(r.elapsed_ms)], ['Summed dispatch time', duration(r.work_ms)],
      ['Repair rounds', num(r.repair_rounds)]]);
    const checks = el('section', 'panel', el('h2', '', 'Executed checks'), r.checks.length ?
      table('Check counts', ['Command', 'Runs', 'Failed', 'Time'], r.checks.map(c =>
        [c.command_id, c.runs, el('span', c.failed ? 'pill bad' : '', c.failed), duration(c.duration_ms)])) :
      sub('No execution details available.'));
    const receipts = el('section', 'panel', el('h2', '', 'Latest activity'), activity(t, r.as_of),
      el('h3', '', 'Server receipt'), stamp(t.last_ingested_at) + ' · ' + age(t.last_ingested_at, r.as_of),
      el('h3', '', 'Uploads · this machine'), local(t.local));
    $('#report').replaceChildren(header, el('div', 'panel', metrics,
      sub('Elapsed between records · Dispatch-to-result intervals include waits and can overlap.')),
      el('div', 'cols', renderTimeline(r), el('aside', '', receipts, usage(r.codex, r.claude), checks)));
  }

  $('#download').onclick = () => {
    if (!report) return;
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    a.download = 'kordrun-' + selected + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('#filters').onsubmit = event => {
    event.preventDefault();
    filters = {};
    if ($('#task').value) filters.task = $('#task').value;
    if ($('#pr').value) filters.pr = $('#pr').value;
    offsets = [0];
    refresh();
  };
  $('#filters').onreset = () => {
    filters = {};
    offsets = [0];
    refresh();
  };
  $('#state').onchange = () => { if (page) renderList(); };
  $('#back').onclick = () => openTask(null);
  $('#close').onclick = () => dialog.close();
  dialog.onclose = () => {
    reading++;
    $('#reference').textContent = $('pre').textContent = '';
    $('#more').onclick = null;
    schedule();
  };
  $('#refresh').onclick = refresh;
  $('#interval').onchange = schedule;
  document.addEventListener('visibilitychange', schedule);
  refresh();
}
