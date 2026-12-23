import { execFileSync } from 'node:child_process';

const repo = 'https://github.com/mmihaylov94/kordrun';
const commitLink = id => '[' + id.slice(0, 12) + '](' + repo + '/commit/' + id + ')';
const prLink = number => '[#' + number + '](' + repo + '/pull/' + number + ')';

// GitHub text is data. Keep a restricted, single-line title or just the PR
// link. Never copy bodies, URLs, author names, local paths or commit messages.
function safeTitle(title) {
  if (typeof title !== 'string' || !/^[\p{L}\p{M}\p{N} .,!?()'’"_+\x60-]{1,200}$/u.test(title) ||
      /(?:password|passwd|secret|token|bearer|credentials?|api[ _-]?key|private[ _-]?key|gh[pousr]_|github_pat_|[a-z0-9_]{24,}|www\.)/i.test(title)) {
    return '(title withheld)';
  }
  return title.trim().replace(/[_\x60]/g, '\\$&');
}

// Require real local refs, including for annotated tags. Do not feed a
// GitHub-provided name to Git's revision parser. Compare publication times,
// since /releases/latest omits prereleases and sorts by commit date.
async function previousRelease(api, git, sha) {
  if (!api) {
    // Offline approximations only. No local tag proves publication.
    const ref = git('describe', '--tags', '--always', '--match', 'v[0-9]*', '--abbrev=0', sha).trim();
    return ref.startsWith('v') ? git('rev-parse', '--verify', 'refs/tags/' + ref + '^{commit}').trim() : null;
  }
  const published = (await api.list('/releases')).filter(release => release.draft !== true);
  if (!published.length) return null;
  const tags = new Map(git('for-each-ref', '--format=%(refname:strip=2) %(objectname)', 'refs/tags')
    .trim().split('\n').map(line => line.split(' ')));
  const ancestors = new Set(git('rev-list', sha).trim().split('\n'));
  let latest;
  for (const { draft, tag_name: tag, published_at } of published) {
    const time = Date.parse(published_at);
    if (draft !== false || !Number.isFinite(time) || !tags.has(tag)) {
      throw new Error('Cannot resolve published release. Check release metadata and fetch all tags.');
    }
    const commit = git('rev-parse', '--verify', tags.get(tag) + '^{commit}').trim();
    if (ancestors.has(commit) && (!latest || time > latest.time || (time === latest.time && tag > latest.tag))) {
      latest = { time, tag, commit };
    }
  }
  if (!latest) throw new Error('No published release is an ancestor of the pinned revision.');
  return latest.commit;
}

async function changes(api, git, range) {
  const lines = [];
  const seen = new Set();
  const log = git('log', '--reverse', '--topo-order', api ? '--format=%H' : '--format=%H %s', range);
  for (const line of log.trimEnd().split('\n').filter(Boolean)) {
    const id = line.slice(0, 40);
    // REST 2026-03-10 removed merge_commit_sha. Ask which PR introduced
    // this commit on the default branch, only within the release range.
    const matches = new Map();
    if (api) {
      for (const pr of await api.list('/commits/' + id + '/pulls')) {
        if (!pr.merged_at || pr.base?.ref !== 'main' || !Number.isSafeInteger(pr.number) || pr.number <= 0) continue;
        matches.set(pr.number, safeTitle(pr.title));
      }
    }
    if (!matches.size) {
      // In this squash-only project a local subject can hint at the PR.
      const hint = !api && /\(#([1-9][0-9]{0,9})\)$/.exec(line);
      lines.push('- ' + (hint ? prLink(hint[1]) + ' ' : '') + commitLink(id));
      continue;
    }
    for (const [number, title] of [...matches].sort(([a], [b]) => a - b)) {
      if (seen.has(number)) continue;
      seen.add(number);
      lines.push('- ' + prLink(number) + ' ' + title);
    }
  }
  return lines.length ? lines : ['No new commits.'];
}

export async function releaseNotes({ api, tag, sha, runId, hash, cwd }) {
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') throw new Error('Full Git history required.');
  const base = await previousRelease(api, git, sha);
  const range = base ? base + '..' + sha : sha;
  const docs = repo + '/blob/' + sha + '/docs/';
  const paths = ['service/migrations', 'service/dashboard-grants.sql'];
  const changed = base ? git('diff', '--name-only', base, sha, '--', ...paths)
    : git('ls-tree', '-r', '--name-only', sha, '--', ...paths);
  const migrations = [...changed.matchAll(/^service\/migrations\/(\d{4})_.*\.sql$/gm)].map(match => match[1]);
  return [
    '# Kordrun ' + tag, '',
    ...(api ? [] : ['Local preview only. Local tags approximate releases and PR links come from squash subjects.', '']),
    'Source [`' + sha + '`](' + repo + '/commit/' + sha + ')',
    ...(runId ? ['', '[CI run](' + repo + '/actions/runs/' + runId + ')'] : []),
    '', 'Bundle SHA-256 `' + hash + '`', '',
    '## Changes', '',
    base ? 'Since ' + commitLink(base) + '.' : 'First release. Includes the full reachable history.', '',
    ...await changes(api, git, range), '',
    '## Upgrade', '',
    'Check compatibility before updating. See the [client upgrade and rollback guide](' + docs + 'USER_WORKFLOWS.md#packaged-command-line).',
    ...(migrations.length ? ['', 'Server migrations ' + migrations.join(', ') +
      ' changed. Review [migration status and backup requirements](' + docs + 'AUDIT_BACKEND.md) before upgrading.'] : []),
    ...(changed.includes('service/dashboard-grants.sql') || migrations.includes('0004')
      ? ['', 'Review [dashboard grants and migration 0004](' + docs + 'AUDIT_BACKEND.md#claude-usage-upgrade-and-rollback).'] : []),
    '', '## Verify offline', '',
    'Check all five files against `SHA256SUMS`. Independently confirm the bundle hash from the trusted CI run for this source.',
    'Replace DOWNLOAD_DIR with the asset directory. Use a trusted checkout of this revision and follow the [verification guide](' + docs + 'RELEASE.md#verify-offline).', '',
    '```text', 'node scripts/release-bundle.mjs verify "DOWNLOAD_DIR/manifest.json" --expect ' + hash, '```', '',
  ].join('\n');
}
