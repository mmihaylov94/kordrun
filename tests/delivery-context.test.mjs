// Delivery context (AC9, U-2, M9, M10, m8): `delivery-context <task-dir>` against isolated temporary repositories with a
// bare remote. Configured tasks take the remote, default and protected branches, prefixes and slug from the latest
// verified config-resolution; bootstrap tasks use origin, task.json's default branch, feat/ and bug/ and a derived slug.
// Raw remote URLs (which may carry credentials) are never printed. No network, no gh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { slugFromRemoteUrl, deliveryContext, refusedBranch } from '../tools/workflow/delivery.mjs';
import { json } from './config-fixtures.mjs';
import { defaultConfig, mergeConfig, createProject } from './runtime-fixtures.mjs';
import { recordLegacyDelivery, deliverIn } from './verification-fixtures.mjs';

const SECRET = 's3cr3tTokenValue123';
const idOf = taskPath => taskPath.split('/').at(-1);

/** Run delivery-context; returns { status, output, raw }. */
async function deliver(p, taskPath, options) {
  // In process by default (K-7); a call with run options (environment, node arguments) and the CLI cases below spawn the CLI.
  const result = options ? p.run(['delivery-context', taskPath], options) : await deliverIn(p, taskPath).then(r => ({ status: r.status, stdout: r.stdout, out: r.raw }));
  let output = null;
  try { output = JSON.parse(result.stdout); } catch { /* reported by the caller's assertions */ }
  return { status: result.status, output, raw: result.out };
}
const codes = output => output.problems.map(problem => problem.code);

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers

test('M9 slugFromRemoteUrl accepts https, scp-ssh and ssh:// forms for github.com only', async () => {
  const accepted = {
    'https://github.com/owner/name.git': 'owner/name',
    'https://github.com/owner/name': 'owner/name',
    'https://github.com/owner/name/': 'owner/name',
    'https://user@github.com/owner/name.git': 'owner/name',
    'https://x-access-token:abc@github.com/Owner/Name.git': 'Owner/Name',
    'https://GitHub.COM/owner/name.git': 'owner/name',
    'git@github.com:owner/name.git': 'owner/name',
    'git@github.com:owner/name': 'owner/name',
    'ssh://git@github.com/owner/name.git': 'owner/name',
    'ssh://git@github.com:22/owner/name': 'owner/name',
    'ssh://github.com/owner/name.git': 'owner/name'
  };
  for (const [url, slug] of Object.entries(accepted)) assert.equal(slugFromRemoteUrl(url), slug, url);
  for (const url of ['https://gitlab.com/owner/name.git', 'git@gitlab.com:owner/name.git', 'https://github.com.evil.example/owner/name',
    'https://github.com/owner', 'https://github.com/owner/name/extra', 'ftp://github.com/owner/name', '/local/path/repo.git', 'C:\\repos\\name.git',
    'owner/name', '', 'git@github.com:owner', 'file:///repo.git']) {
    assert.equal(slugFromRemoteUrl(url), null, url);
  }
});

test('AC9 refusedBranch names main, master, HEAD, the default, remote HEAD default, protected, remote-prefixed and refs/ branches', async () => {
  const policy = { remote: 'upstream', defaultBranch: 'trunk', remoteHeadDefault: 'develop', protectedBranches: ['release'] };
  assert.deepEqual(refusedBranch('feature/x', policy), []);
  assert.ok(refusedBranch('main', policy).includes('main'));
  assert.ok(refusedBranch('MASTER', policy).includes('master'));
  assert.ok(refusedBranch('head', policy).includes('head'));
  assert.ok(refusedBranch('Trunk', policy).includes('default-branch'));
  assert.ok(refusedBranch('develop', policy).includes('remote-head-default'));
  assert.ok(refusedBranch('release', policy).includes('protected'));
  assert.ok(refusedBranch('upstream/feature/x', policy).includes('remote-prefix'));
  assert.ok(refusedBranch('refs/heads/x', policy).includes('refs-prefix'));
  assert.ok(refusedBranch('', policy).length > 0);
});

/** A synthetic configured task context plus a recording fake git (no repository needed). */
function syntheticContext({ workflow = 'feature', branch, current = branch, remote = 'upstream', defaultBranch = 'trunk', protectedBranches = ['release'],
  prefixes = { feature: 'feature/', bug: 'fix/' }, slug = 'owner/rt-demo', urls = { fetch: ['https://github.com/owner/rt-demo.git'], push: ['https://github.com/owner/rt-demo.git'] },
  remotes = [remote], remoteHead = defaultBranch } = {}) {
  const configuration = {
    configured: true, state: 'current', changed_sources: [],
    task: { id: 'case', workflow, branch }, tasksRoot: 'work/audit', current_branch: current, branch_matches: current === branch,
    latest: { sequence: 1, resolution_path: 'config/001-resolution.json', evidence_sha256: 'a'.repeat(64), resolution: {
      repository_slug: slug,
      effective: { repository: { remote, default_branch: defaultBranch, protected_branches: protectedBranches, slug }, tasks: { branch_prefixes: prefixes } }
    } }
  };
  const calls = [];
  const git = (root, ...args) => {
    calls.push(args.join(' '));
    const key = args.join(' ');
    if (key === 'remote') return remotes.join('\n') + '\n';
    if (key.startsWith('symbolic-ref')) { if (remoteHead) return 'refs/remotes/' + remote + '/' + remoteHead + '\n'; throw Object.assign(new Error('no'), { status: 1 }); }
    if (key === `remote get-url --all ${remote}`) return urls.fetch.join('\n') + '\n';
    if (key === `remote get-url --all --push ${remote}`) return urls.push.join('\n') + '\n';
    throw new Error('unexpected git call: ' + key);
  };
  return { configuration, git, calls };
}
const contextOf = overrides => {
  const { configuration, git, calls } = syntheticContext(overrides);
  return { output: deliveryContext({ configuration, taskPath: 'work/audit/case', git, root: '/unused', listBranchTasks: () => [] }), calls };
};

test('AC9 a protected, default, main, remote-prefixed or refs/ task branch is a delivery problem on a configured task', async () => {
  for (const [branch, detail] of [['release', 'protected'], ['trunk', 'default-branch'], ['main', 'main'], ['upstream/feature/x', 'remote-prefix'], ['refs/heads/x', 'refs-prefix']]) {
    const { output } = contextOf({ branch });
    assert.equal(output.ok, false, branch);
    assert.ok(codes(output).includes('branch-refused:' + detail), `${branch}: ${codes(output)}`);
  }
  const { output, calls } = contextOf({ branch: 'feature/x' });
  assert.equal(output.ok, true, JSON.stringify(output.problems));
  assert.ok(calls.every(call => /^(remote|symbolic-ref|remote get-url)/.test(call)), 'only read-only git calls: ' + calls.join(' | '));
});

test('AC9 a bug task whose branch lacks the configured bug prefix is a problem; the configured bug prefix passes', async () => {
  assert.ok(codes(contextOf({ workflow: 'bug', branch: 'bug/x' }).output).includes('bug-prefix'));
  assert.ok(codes(contextOf({ workflow: 'bug', branch: 'feature/x' }).output).includes('bug-prefix'));
  const ok = contextOf({ workflow: 'bug', branch: 'fix/x' }).output;
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  assert.equal(ok.expected_prefix, 'fix/');
});

test('AC9/M9/U-2 delivery context on a configured task (one shared repository; each case sets the remote it needs)', async group => {
  const shared = configuredProject(group);
  const originalUrl = shared.p.git('remote', 'get-url', 'upstream');
  await group.test('U-2 a remote URL that is not a recognised GitHub URL stops delivery (the fixture remote is a local path)', async t => {
    const { p, taskPath } = shared;
    const { status, output, raw } = (await deliver(p, taskPath));
    assert.equal(status, 1, raw);
    assert.equal(output.ok, false);
    assert.ok(codes(output).includes('remote-url-unparsed'), JSON.stringify(output.problems));
    assert.equal(output.remote, 'upstream');
    assert.deepEqual(output.argv.push.slice(0, 4), ['git', 'push', '-u', 'upstream']);
  });
  await group.test('AC9 configured task: upstream remote, trunk default, release protected, feature/ and fix/ prefixes, slug and argv', async t => {
    const { p, taskPath, branch } = shared;
    setUrl(p, 'https://github.com/owner/rt-demo.git');
    const before = p.snapshot();
    const { status, output, raw } = (await deliver(p, taskPath));
    assert.equal(status, 0, raw);
    assert.equal(output.kind, 'kordrun-delivery-context');
    assert.equal(output.ok, true);
    assert.deepEqual(output.problems, []);
    assert.equal(output.configured, true);
    assert.equal(output.remote, 'upstream');
    assert.equal(output.default_branch, 'trunk');
    assert.deepEqual(output.protected_branches, ['release']);
    assert.deepEqual(output.prefixes, { feature: 'feature/', bug: 'fix/' });
    assert.equal(output.expected_prefix, 'feature/');
    assert.equal(output.repository_slug, 'owner/rt-demo');
    assert.equal(output.slug_source, 'configured');
    assert.equal(output.task.branch, branch);
    assert.equal(output.task.workflow, 'feature');
    assert.equal(output.current_branch, branch);
    assert.ok(branch.startsWith('feature/'));
    assert.deepEqual(output.argv.push, ['git', 'push', '-u', 'upstream', `HEAD:refs/heads/${branch}`]);
    for (const key of ['pr_lookup', 'pr_create_draft']) {
      const argv = output.argv[key];
      assert.equal(argv[0], 'gh');
      assert.deepEqual(argv.slice(argv.indexOf('--repo'), argv.indexOf('--repo') + 2), ['--repo', 'owner/rt-demo']);
    }
    const create = output.argv.pr_create_draft;
    assert.ok(create.includes('--draft'));
    assert.equal(create[create.indexOf('--base') + 1], 'trunk');
    assert.equal(create[create.indexOf('--head') + 1], branch);
    assert.deepEqual(output.remote_urls, [{ kind: 'fetch', host: 'github.com', slug: 'owner/rt-demo', matches: true }, { kind: 'push', host: 'github.com', slug: 'owner/rt-demo', matches: true }]);
    assert.deepEqual(output.earlier_tasks, []);
    assert.deepEqual(p.snapshot(), before, 'delivery-context is read-only');
    assert.ok(!/origin/.test(JSON.stringify(output.argv)), 'no hardcoded origin');
  });
  await group.test('M9 every accepted URL form matches the configured slug case-insensitively and no URL or credential is ever printed', async t => {
    const { p, taskPath } = shared;
    const forms = [
      'https://github.com/owner/rt-demo', 'https://github.com/owner/rt-demo.git', 'https://github.com/owner/rt-demo/',
      'https://GitHub.com/OWNER/RT-DEMO.git', `https://deploy:${SECRET}@github.com/owner/rt-demo.git`, `https://${SECRET}@github.com/owner/rt-demo`,
      'git@github.com:owner/rt-demo.git', 'git@github.com:Owner/Rt-Demo', 'ssh://git@github.com/owner/rt-demo.git', 'ssh://git@github.com:22/owner/rt-demo.git'
    ];
    for (const url of forms) {
      setUrl(p, url);
      const { status, output, raw } = (await deliver(p, taskPath));
      assert.equal(status, 0, `${url}\n${raw}`);
      assert.equal(output.ok, true, url);
      assert.ok(output.remote_urls.every(entry => entry.matches), url);
      assert.ok(!raw.includes(SECRET), `${url}: a credential was printed`);
      assert.ok(!raw.includes('deploy:'), `${url}: userinfo was printed`);
      assert.ok(!raw.includes('github.com/owner') && !raw.includes('git@github.com'), `${url}: the raw URL was printed`);
    }
  });
  await group.test('U-2 a fetch URL naming another slug, another host or an unrecognised form is a problem on a configured task', async t => {
    const { p, taskPath } = shared;
    const cases = [
      ['https://github.com/other/rt-demo.git', 'remote-slug-mismatch'],
      ['https://github.com/owner/other.git', 'remote-slug-mismatch'],
      ['https://gitlab.com/owner/rt-demo.git', 'remote-slug-mismatch'],
      ['git@bitbucket.org:owner/rt-demo.git', 'remote-slug-mismatch'],
      [`https://deploy:${SECRET}@github.com/other/rt-demo.git`, 'remote-slug-mismatch'],
      ['https://example.invalid/not-a-github-url', 'remote-url-unparsed'],
      ['ftp://github.com/owner/rt-demo', 'remote-url-unparsed']
    ];
    for (const [url, code] of cases) {
      setUrl(p, url);
      const { status, output, raw } = (await deliver(p, taskPath));
      assert.equal(status, 1, `${url}\n${raw}`);
      assert.equal(output.ok, false);
      assert.ok(codes(output).includes(code), `${url}: ${JSON.stringify(output.problems)}`);
      assert.ok(!raw.includes(SECRET), `${url}: credential printed`);
      assert.ok(!output.remote_urls.every(entry => entry.matches), url);
    }
  });
  await group.test('M9 a push URL that differs from the fetch URL is pushurl-slug-mismatch; every push URL is checked and none is printed', async t => {
    const { p, taskPath } = shared;
    setUrl(p, 'https://github.com/owner/rt-demo.git', { push: `https://deploy:${SECRET}@github.com/other/elsewhere.git` });
    let result = (await deliver(p, taskPath));
    assert.equal(result.status, 1, result.raw);
    assert.ok(codes(result.output).includes('pushurl-slug-mismatch'), JSON.stringify(result.output.problems));
    assert.ok(!result.raw.includes(SECRET));
    assert.ok(result.output.remote_urls.some(entry => entry.kind === 'push' && !entry.matches));

    // A matching first push URL plus a second, mismatching one is still a problem.
    p.git('remote', 'set-url', '--delete', '--push', 'upstream', 'elsewhere');
    setUrl(p, 'https://github.com/owner/rt-demo.git', { push: ['git@github.com:owner/rt-demo.git', 'git@github.com:owner/second-target.git'] });
    result = (await deliver(p, taskPath));
    assert.equal(result.status, 1, result.raw);
    assert.ok(codes(result.output).includes('pushurl-slug-mismatch'));
    assert.equal(result.output.remote_urls.filter(entry => entry.kind === 'push').length, 2);
  });
  await group.test('AC9 a wrong current branch is the branch-mismatch problem with exit 1 (not a precondition failure)', async t => {
    const { p, taskPath, branch } = shared;
    setUrl(p, 'https://github.com/owner/rt-demo.git');
    p.git('switch', '-q', '-c', 'elsewhere');
    const { status, output, raw } = (await deliver(p, taskPath));
    assert.equal(status, 1, raw);
    assert.equal(output.ok, false);
    assert.ok(codes(output).includes('branch-mismatch'));
    assert.equal(output.current_branch, 'elsewhere');
    p.git('switch', '-q', branch); // leave the shared repository on the task branch
  });
  await group.test('AC9 a missing configured remote is a problem naming the remote', async t => {
    const { p, taskPath } = shared;
    p.git('remote', 'rename', 'upstream', 'gone');
    const { status, output, raw } = (await deliver(p, taskPath));
    assert.equal(status, 1, raw);
    assert.ok(codes(output).includes('remote-missing'));
    assert.equal(output.remote, 'upstream');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Runtime CLI, configured project

function configuredProject(t, config = defaultConfig()) {
  const p = createProject(t, { config });
  const started = p.start('delivery-demo');
  return { p, taskPath: started.taskPath, branch: started.branch };
}
const setUrl = (p, url, { push = null } = {}) => {
  p.git('remote', 'set-url', 'upstream', url);
  if (push) for (const [index, value] of [].concat(push).entries()) p.git('remote', 'set-url', ...(index === 0 ? [] : ['--add']), '--push', 'upstream', value);
};








test('F7 an unresolved committed configuration change is exit 3 config-changed-unresolved with the changed sources', async t => {
  const { p, taskPath } = configuredProject(t);
  setUrl(p, 'https://github.com/owner/rt-demo.git');
  p.commitConfig(json(mergeConfig(defaultConfig(), { project: { name: 'Renamed after start' } })));
  const { status, output, raw } = (await deliver(p, taskPath));
  assert.equal(status, 3, raw);
  assert.equal(output.kind, 'kordrun-precondition');
  assert.equal(output.code, 'config-changed-unresolved');
  assert.ok(output.details.changed_sources.includes('kordrun.config.json'), JSON.stringify(output.details));
  assert.match(output.message, /resume/);
  p.ok(['resume', taskPath]);
  assert.equal((await deliver(p, taskPath)).status, 0, 'after resume the context is current again');
});

test('F7 an uncommitted or invalid configuration is exit 3 and never falls back to bootstrap values', async t => {
  const { p, taskPath } = configuredProject(t);
  setUrl(p, 'https://github.com/owner/rt-demo.git');
  const original = readFileSync(join(p.root, 'kordrun.config.json'), 'utf8');
  writeFileSync(join(p.root, 'kordrun.config.json'), json(mergeConfig(defaultConfig(), { project: { name: 'Edited, uncommitted' } })));
  let result = (await deliver(p, taskPath));
  assert.equal(result.status, 3, result.raw);
  assert.equal(result.output.kind, 'kordrun-precondition');
  assert.equal(result.output.code, 'config-uncommitted');
  writeFileSync(join(p.root, 'kordrun.config.json'), original);
  p.commitConfig(json({ ...defaultConfig(), bogus_setting: true }));
  result = (await deliver(p, taskPath));
  assert.equal(result.status, 3, result.raw);
  assert.equal(result.output.code, 'config-invalid');
});

test('AC9 a bug task uses the configured bug prefix in its expected prefix and push argv', async t => {
  const p = createProject(t);
  const started = p.start('delivery-bug', ['--workflow', 'bug']);
  setUrl(p, 'git@github.com:owner/rt-demo.git');
  const { status, output, raw } = (await deliver(p, started.taskPath));
  assert.equal(status, 0, raw);
  assert.equal(output.task.workflow, 'bug');
  assert.equal(output.expected_prefix, 'fix/');
  assert.ok(started.branch.startsWith('fix/'));
  assert.deepEqual(output.argv.push, ['git', 'push', '-u', 'upstream', `HEAD:refs/heads/${started.branch}`]);
});

test('AC9 earlier tasks on a reused branch are listed with their open items (M10)', async t => {
  const { p, taskPath, branch } = configuredProject(t);
  p.write('.scratch/event.json', JSON.stringify({ type: 'checkpoint', stage: 'Earlier work', next_action: 'Continue', open_items: ['Owner accepts the UI'] }));
  p.ok(['record', taskPath, '--input', '.scratch/event.json']);
  p.commitAll('Earlier task');
  const second = p.start('delivery-second', ['--branch', branch]);
  setUrl(p, 'https://github.com/owner/rt-demo.git'); // only after the start: it fetches, and a GitHub URL must never be contacted
  const { status, output, raw } = (await deliver(p, second.taskPath));
  assert.equal(status, 0, raw);
  assert.equal(output.earlier_tasks.length, 1, JSON.stringify(output.earlier_tasks));
  const [earlier] = output.earlier_tasks;
  assert.ok(String(earlier.task).endsWith(idOf(taskPath)));
  assert.equal(earlier.unreadable, false);
  assert.ok(JSON.stringify(earlier.open_items).includes('Owner accepts the UI'), JSON.stringify(earlier));
});

test('M10 an earlier task whose latest delivery record lacks open_items (older format) is listed as unreconciled', async t => {
  // What the runtime does today: a delivery record without open_items does not reconcile. Items recorded by an earlier
  // checkpoint stay listed (reconciled false); with nothing recorded the task is listed with an empty list and no gate.
  const { p, taskPath, branch } = configuredProject(t);
  const withItems = recordLegacyDelivery(p, taskPath, { items: ['Owner accepts the UI'] });
  p.commitAll('Earlier task, older delivery record with an open item');
  const second = p.start('delivery-legacy-empty', ['--branch', branch]);
  const withoutItems = recordLegacyDelivery(p, second.taskPath, { items: [] });
  p.commitAll('Earlier task, older delivery record without items');
  const third = p.start('delivery-legacy-later', ['--branch', branch]);
  setUrl(p, 'https://github.com/owner/rt-demo.git'); // after the starts, which fetch
  const { status, output, raw } = (await deliver(p, third.taskPath));
  assert.equal(status, 0, raw);
  assert.equal(output.earlier_tasks.length, 2, JSON.stringify(output.earlier_tasks));
  const byTask = Object.fromEntries(output.earlier_tasks.map(task => [idOf(task.task), task]));

  const listed = byTask[idOf(taskPath)];
  assert.equal(listed.unreadable, false);
  assert.equal(listed.source, 'delivery');
  assert.equal(listed.sequence, withItems.sequence);
  assert.equal(listed.reconciled, false);
  assert.deepEqual(listed.open_items, ['Owner accepts the UI']);

  const empty = byTask[idOf(second.taskPath)];
  assert.equal(empty.unreadable, false);
  assert.equal(empty.source, 'delivery');
  assert.equal(empty.sequence, withoutItems.sequence);
  assert.equal(empty.reconciled, false);
  assert.deepEqual(empty.open_items, [], 'unreconciled without a gate: nothing is listed to carry');

  // m-3: an earlier task whose task.json cannot be parsed is listed as unreadable (it must be settled), not dropped.
  writeFileSync(join(p.root, ...second.taskPath.split('/'), 'task.json'), '{ this is not json');
  const again = (await deliver(p, third.taskPath));
  assert.equal(again.status, 0, again.raw);
  assert.equal(again.output.earlier_tasks.length, 2, JSON.stringify(again.output.earlier_tasks));
  const broken = again.output.earlier_tasks.find(task => idOf(task.task) === idOf(second.taskPath));
  assert.ok(broken, JSON.stringify(again.output.earlier_tasks));
  assert.equal(broken.unreadable, true);
  assert.ok(!JSON.stringify(broken).includes(p.root.replaceAll('\\', '/')), 'the error never echoes the repository root');
});

// ---------------------------------------------------------------------------------------------------------------
// Bootstrap path

test('AC9 bootstrap task: origin, the default branch from task.json, feat/ and bug/, and a slug derived from the fetch URL', async t => {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const started = p.start('bootstrap-delivery');
  p.git('remote', 'set-url', 'origin', 'https://github.com/Some-Owner/some-repo.git');
  const before = p.snapshot();
  const { status, output, raw } = (await deliver(p, started.taskPath));
  assert.equal(status, 0, raw);
  assert.equal(output.configured, false);
  assert.equal(output.configuration, 'configuration not recorded');
  assert.equal(output.remote, 'origin');
  assert.equal(output.default_branch, 'trunk', 'the default branch comes from task.json');
  assert.deepEqual(output.protected_branches, []);
  assert.deepEqual(output.prefixes, { feature: 'feat/', bug: 'bug/' });
  assert.equal(output.expected_prefix, 'feat/');
  assert.equal(output.repository_slug, 'Some-Owner/some-repo');
  assert.equal(output.slug_source, 'derived');
  assert.ok(started.branch.startsWith('feat/'));
  assert.deepEqual(output.argv.push, ['git', 'push', '-u', 'origin', `HEAD:refs/heads/${started.branch}`]);
  assert.deepEqual(p.snapshot(), before);
});

test('M9 bootstrap task: a push URL naming another slug is a warning only; credentials are never printed', async t => {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const started = p.start('bootstrap-push');
  setUrl2(p, 'https://github.com/some-owner/some-repo.git', `https://deploy:${SECRET}@github.com/other/place.git`);
  const { status, output, raw } = (await deliver(p, started.taskPath));
  assert.equal(status, 0, raw);
  assert.equal(output.ok, true);
  assert.deepEqual(output.problems, []);
  assert.ok(output.warnings.length > 0, 'the differing push URL is reported as a warning');
  assert.ok(!raw.includes(SECRET));
});
function setUrl2(p, fetch, push) {
  p.git('remote', 'set-url', 'origin', fetch);
  p.git('remote', 'set-url', '--push', 'origin', push);
}

test('AC9 bootstrap task whose remote URL is not a GitHub URL still gives a context (no slug, gh argv omit --repo)', async t => {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const started = p.start('bootstrap-local');
  const { status, output, raw } = (await deliver(p, started.taskPath));
  assert.equal(status, 0, raw);
  assert.equal(output.repository_slug, null);
  assert.ok(!output.argv.pr_create_draft.includes('--repo'));
  assert.ok(output.warnings.length > 0);
});

test('F7 usage errors: a missing task argument is exit 2 and an unknown task directory is a refusal', async t => {
  const p = createProject(t);
  const noArgument = p.run(['delivery-context']);
  assert.equal(noArgument.status, 2, noArgument.out);
  const unknown = p.run(['delivery-context', 'work/audit/2026-01-01-does-not-exist']);
  assert.notEqual(unknown.status, 0, unknown.out);
});
