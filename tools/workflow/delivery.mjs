// Read-only delivery context (AC9, U-2, M9): remote, branches, prefixes, repository slug and the
// push/PR argv the commit and CI skills use. Git is reached only through the injected deps.git helper;
// raw remote URLs are never printed because they can carry credentials.
// Exit codes: 0 ok, 1 problems, 2 invalid arguments, 3 precondition.

const GITHUB_HOST = 'github.com';
export const LOCAL_COMMIT_NOTE = 'committed locally; CI not run; not ready';
const OWNER = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?';
const NAME = '[A-Za-z0-9._-]+';
const URL_FORMS = [
  // https://[user[:secret]@]host[:port]/owner/name[.git][/]
  new RegExp('^https://(?:[^@/\\s]+@)?([^@/:\\s]+)(?::\\d+)?/(' + OWNER + ')/(' + NAME + ')/?$'),
  // ssh://[user@]host[:port]/owner/name[.git][/]
  new RegExp('^ssh://(?:[^@/\\s]+@)?([^@/:\\s]+)(?::\\d+)?/(' + OWNER + ')/(' + NAME + ')/?$'),
  // scp-like: user@host:owner/name[.git]
  new RegExp('^[A-Za-z0-9._-]+@([^@/:\\s]+):(' + OWNER + ')/(' + NAME + ')/?$'),
];

/** Parse a GitHub-style remote URL. Returns { host, owner, name, slug } or null; never echoes credentials. */
export function parseRemoteUrl(url) {
  if (typeof url !== 'string') return null;
  const value = url.trim();
  for (const form of URL_FORMS) {
    const match = form.exec(value);
    if (!match) continue;
    const name = match[3].replace(/\.git$/i, '');
    if (!name || name === '.' || name === '..') return null;
    return { host: match[1].toLowerCase(), owner: match[2], name, slug: match[2] + '/' + name };
  }
  return null;
}

/** owner/name for a github.com remote URL (https, scp-ssh or ssh://), otherwise null. */
export function slugFromRemoteUrl(url) {
  const parsed = parseRemoteUrl(url);
  return parsed && parsed.host === GITHUB_HOST ? parsed.slug : null;
}

const sameSlug = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const lines = text => String(text ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const precondition = (code, message, details = {}) => ({ output: { kind: 'kordrun-precondition', code, message, details }, exitCode: 3 });
const invalid = (code, message) => ({ output: { kind: 'kordrun-diagnostics', diagnostics: [{ code, pointer: '', message }] }, exitCode: 2 });

function tryGit(git, root, ...args) {
  try { return { ok: true, text: git(root, ...args) }; } catch (error) { return { ok: false, status: error?.status ?? null }; }
}

/** Configured values come from the latest resolution's effective settings; bootstrap values otherwise. */
function settingsFrom(configuration) {
  const task = configuration.task ?? {};
  if (configuration.configured) {
    const effective = configuration.latest?.resolution?.effective ?? configuration.resolution?.effective;
    if (!effective?.repository || !effective?.tasks) throw new Error('The latest config-resolution has no effective repository/tasks settings.');
    return {
      source: 'configured',
      remote: effective.repository.remote,
      defaultBranch: effective.repository.default_branch ?? null,
      protectedBranches: [...(effective.repository.protected_branches ?? [])],
      prefixes: { feature: effective.tasks.branch_prefixes?.feature ?? 'feat/', bug: effective.tasks.branch_prefixes?.bug ?? 'bug/' },
      slug: effective.repository.slug ?? configuration.latest?.resolution?.repository_slug ?? null,
    };
  }
  return {
    source: 'bootstrap', remote: 'origin', defaultBranch: task.default_branch ?? null, protectedBranches: [],
    prefixes: { feature: 'feat/', bug: 'bug/' }, slug: null,
  };
}

/** Refusal rule (contract shared rules and §15 branch refusal); returns detail codes. */
export function refusedBranch(branch, { remote, defaultBranch, remoteHeadDefault, protectedBranches }) {
  const reasons = [];
  if (typeof branch !== 'string' || !branch) return ['empty'];
  const lower = branch.toLowerCase();
  if (lower === 'main') reasons.push('main');
  if (lower === 'master') reasons.push('master');
  if (lower === 'head') reasons.push('head');
  if (defaultBranch && lower === defaultBranch.toLowerCase()) reasons.push('default-branch');
  if (remoteHeadDefault && lower === remoteHeadDefault.toLowerCase()) reasons.push('remote-head-default');
  if (protectedBranches.includes(branch)) reasons.push('protected');
  if (branch.startsWith(remote + '/')) reasons.push('remote-prefix');
  if (branch.startsWith('refs/')) reasons.push('refs-prefix');
  return reasons;
}

/**
 * Assemble the context from the task configuration and read-only git observations (injected git only).
 * @param {{ configuration, taskPath, git, root, listBranchTasks }} input
 */
export function deliveryContext({ configuration, taskPath, git, root, listBranchTasks }) {
  const settings = settingsFrom(configuration);
  // Local-commit delivery comes only from a recorded explicit user instruction (task-override record).
  const effectiveTask = configuration.configured ? (configuration.latest?.resolution?.effective ?? configuration.resolution?.effective)?.task : null;
  const deliveryMode = effectiveTask?.delivery_mode === 'local-commit' ? 'local-commit' : 'pull-request';
  const localOnly = deliveryMode === 'local-commit';
  const task = configuration.task ?? {};
  const branch = task.branch ?? null;
  const workflow = task.workflow ?? null;
  const problems = [];
  const warnings = [];
  // In local-commit mode nothing is pushed: remote and PR-base problems do not apply; branch refusals still do.
  const REMOTE_ONLY = new Set(['remote-missing', 'remote-url-unparsed', 'remote-slug-mismatch', 'pushurl-slug-mismatch', 'default-branch-unknown']);
  const problem = (code, message) => { if (!(localOnly && REMOTE_ONLY.has(code))) problems.push({ code, message }); };

  const currentBranch = configuration.current_branch ?? null;
  const branchMatches = configuration.branch_matches ?? (currentBranch !== null && currentBranch === branch);
  if (!branchMatches) problem('branch-mismatch', 'current branch ' + (currentBranch || '(detached)') + ' is not the recorded task branch ' + branch);

  const remotes = tryGit(git, root, 'remote');
  const remotePresent = remotes.ok && lines(remotes.text).includes(settings.remote);
  if (!remotePresent) problem('remote-missing', 'remote ' + settings.remote + ' is not configured in this checkout');

  let remoteHeadDefault = null;
  if (remotePresent) {
    const head = tryGit(git, root, 'symbolic-ref', '--quiet', 'refs/remotes/' + settings.remote + '/HEAD');
    const prefix = 'refs/remotes/' + settings.remote + '/';
    if (head.ok && head.text.startsWith(prefix)) remoteHeadDefault = head.text.slice(prefix.length);
    else warnings.push({ code: 'remote-head-unknown', message: settings.remote + '/HEAD is not set locally; its default branch was not compared' });
  }

  for (const detail of refusedBranch(branch, { ...settings, remoteHeadDefault })) {
    problem('branch-refused:' + detail, 'the task branch ' + branch + ' is refused for delivery (' + detail + ')');
  }
  const expectedPrefix = workflow === 'bug' ? settings.prefixes.bug : settings.prefixes.feature;
  if (workflow === 'bug' && !(branch ?? '').startsWith(settings.prefixes.bug)) {
    problem('bug-prefix', 'bug work requires a branch starting with ' + settings.prefixes.bug);
  }
  if (!settings.defaultBranch) problem('default-branch-unknown', 'no default branch is recorded for this task; the PR base cannot be established');

  // Fetch URLs and every push URL. Only host, slug and the comparison are kept.
  const remoteUrls = [];
  let slug = settings.slug;
  let slugSource = settings.source === 'configured' ? 'configured' : null;
  if (remotePresent) {
    const fetch = tryGit(git, root, 'remote', 'get-url', '--all', settings.remote);
    const push = tryGit(git, root, 'remote', 'get-url', '--all', '--push', settings.remote);
    const observed = [
      ...(fetch.ok ? lines(fetch.text) : []).map(url => ({ kind: 'fetch', url })),
      ...(push.ok ? lines(push.text) : []).map(url => ({ kind: 'push', url })),
    ];
    if (!fetch.ok || !push.ok) problem('remote-url-unparsed', 'the URLs of remote ' + settings.remote + ' could not be read');
    if (settings.source === 'bootstrap') {
      const first = observed.find(item => item.kind === 'fetch');
      slug = first ? slugFromRemoteUrl(first.url) : null;
      slugSource = slug ? 'derived' : null;
      if (!slug) warnings.push({ code: 'slug-not-derived', message: 'the fetch URL of ' + settings.remote + ' is not a recognised github.com URL; gh argv omit --repo' });
    }
    for (const { kind, url } of observed) {
      const parsed = parseRemoteUrl(url);
      const github = parsed?.host === GITHUB_HOST;
      const matches = Boolean(github && slug && sameSlug(parsed.slug, slug));
      remoteUrls.push({ kind, host: parsed?.host ?? null, slug: parsed?.slug ?? null, matches });
      if (matches) continue;
      if (settings.source === 'configured') {
        if (!parsed) problem('remote-url-unparsed', 'a ' + kind + ' URL of remote ' + settings.remote + ' is not a recognised https, scp-ssh or ssh:// URL');
        else if (kind === 'fetch') problem('remote-slug-mismatch', 'the fetch URL of ' + settings.remote + ' names ' + parsed.host + '/' + parsed.slug + ', not ' + GITHUB_HOST + '/' + slug);
        else problem('pushurl-slug-mismatch', 'a push URL of ' + settings.remote + ' names ' + parsed.host + '/' + parsed.slug + ', not ' + GITHUB_HOST + '/' + slug);
      } else if (slug) {
        warnings.push({ code: kind === 'push' ? 'pushurl-slug-differs' : 'fetch-url-slug-differs', message: 'a ' + kind + ' URL of ' + settings.remote + ' does not name the derived slug ' + slug });
      }
    }
  }

  const repo = slug ? ['--repo', slug] : [];
  const base = settings.defaultBranch ?? '<default-branch>';
  const earlierTasks = listBranchTasks ? listBranchTasks(root, { branch, tasksRoot: configuration.tasksRoot, exclude: taskPath }) : [];
  return {
    kind: 'kordrun-delivery-context',
    schema_version: 1,
    ok: problems.length === 0,
    configured: Boolean(configuration.configured),
    source: settings.source,
    configuration: configuration.configured
      ? { record_sequence: configuration.latest?.sequence ?? null, resolution_path: configuration.latest?.resolution_path ?? null, evidence_sha256: configuration.latest?.evidence_sha256 ?? null }
      : 'configuration not recorded',
    task: { path: taskPath, id: task.id ?? null, workflow, branch },
    current_branch: currentBranch,
    branch_matches: branchMatches,
    delivery_mode: deliveryMode,
    ...(localOnly ? { note: LOCAL_COMMIT_NOTE } : {}),
    remote: settings.remote,
    remote_present: remotePresent,
    remote_urls: remoteUrls,
    default_branch: settings.defaultBranch,
    remote_head_default: remoteHeadDefault,
    protected_branches: settings.protectedBranches,
    prefixes: settings.prefixes,
    expected_prefix: expectedPrefix,
    repository_slug: slug,
    slug_source: slugSource,
    argv: localOnly ? {} : {
      push: ['git', 'push', '-u', settings.remote, 'HEAD:refs/heads/' + branch],
      pr_lookup: ['gh', 'pr', 'list', ...repo, '--head', branch, '--base', base, '--state', 'all',
        '--json', 'number,state,isDraft,url,headRefName,baseRefName,headRefOid'],
      pr_create_draft: ['gh', 'pr', 'create', '--draft', ...repo, '--base', base, '--head', branch, '--title', '<title>', '--body-file', '<body-file>'],
      pr_convert_to_draft: ['gh', 'pr', 'ready', '<number>', ...repo, '--undo'],
      pr_ready: ['gh', 'pr', 'ready', '<number>', ...repo],
    },
    earlier_tasks: earlierTasks,
    problems,
    warnings,
  };
}

/** CLI: delivery-context <task-dir>. */
export async function deliveryContextMain(args, deps) {
  const positionals = args.filter(arg => !arg.startsWith('--'));
  if (positionals.length !== 1 || positionals.length !== args.length) return invalid('usage', 'Usage: delivery-context <task-dir>');
  const taskPath = positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
  const configuration = deps.taskConfiguration(deps.root, taskPath, { allowBranchMismatch: true });
  if (configuration.state === 'changed-unresolved') {
    return precondition('config-changed-unresolved', 'configuration changed since the last resolution; run runtime resume ' + taskPath + ' first',
      { changed_sources: [...(configuration.changed_sources ?? [])] });
  }
  const output = deliveryContext({ configuration, taskPath, git: deps.git, root: deps.root, listBranchTasks: deps.listBranchTasks });
  return { output, exitCode: output.ok ? 0 : 1 };
}
