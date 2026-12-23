// Build only from a throwaway Git index. Run installed programs outside that
// repository with synthetic homes, an offline npm prefix and no provider session.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync,
} from 'node:fs';
import { get } from 'node:https';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { canonicalDigest, verifyPlugin } from '../scripts/plugin-package.mjs';
import { readTarball } from '../tools/cli/tar.mjs';
import { collectorVersion } from '../tools/workflow/collector.mjs';
import { put, REPO, runGit, tempDir } from './config-fixtures.mjs';
import { applyDashboardGrants, certificates } from './dashboard-fixture.mjs';
import {
  buildTar, extractTarball, HEX64, npmEnvironment, readJson, runNpm, sha256, snapshotTree, withTimeout,
} from './kordrun-fixtures.mjs';
import { freePort, SERVICE_DIR, setupPostgres } from './pg-harness.mjs';

function success(result) {
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout;
}

function node(cwd, env, ...args) {
  return spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
}

function fixture(t) {
  const dir = tempDir(t, 'kr-bundle-'), src = join(dir, 'source'), home = join(dir, 'profile');
  mkdirSync(home);
  const env = {
    ...Object.fromEntries(Object.entries(npmEnvironment(dir)).filter(([key]) =>
      /^(npm_.*|path|pathext|comspec|systemroot|windir|tmp|temp|tmpdir|lang)$/i.test(key))),
    HOME: home, USERPROFILE: home, APPDATA: join(home, 'roaming'), LOCALAPPDATA: join(home, 'local'),
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    KORDRUN_REQUIRE_OVERRIDES: '1',
  };
  const tracked = runGit(REPO, ['ls-files', '-z'], env).split('\0').filter(Boolean);
  for (const path of tracked) put(src, path, readFileSync(join(REPO, path)));
  runGit(src, ['init', '-q'], env);
  runGit(src, ['add', '-f', '.'], env);
  const marker = randomUUID();
  for (const path of ['plugin/docs/private.md', 'tools/workflow/private.mjs', 'docs/tasks/private.md',
    'service/lib/private.mjs', 'service/dashboard/private.js', 'service/migrations/0999_private.sql',
    'service/.env', 'service/node_modules/private/index.js', 'service/owner.key']) put(src, path, marker);

  function build(label) {
    const info = JSON.parse(success(runNpm(['run', '--silent', 'release:bundle'], { cwd: src, env })));
    assert.match(info.bundle_hash, HEX64);
    assert.ok(!isAbsolute(info.manifest) && !info.manifest.includes('..'));
    const output = join(src, info.manifest);
    const manifest = readJson(output);
    assert.equal(manifest.schema_version, 1);
    assert.equal(manifest.bundle_hash, info.bundle_hash);
    assert.equal(manifest.bundle_hash, canonicalDigest({
      client: manifest.client.content_hash, server: manifest.server.content_hash,
    }));
    // Move the entire distribution out of the source tree, forcing a fresh rebuild.
    const dest = join(dir, label);
    assert.equal(basename(output), 'manifest.json');
    assert.ok(relative(join(src, 'dist'), output).startsWith('bundle-'));
    renameSync(dirname(output), dest);
    const bundle = { manifest, path: join(dest, 'manifest.json'), entries: {} };
    for (const part of ['client', 'server']) {
      const component = manifest[part];
      assert.match(component.file, /^[a-zA-Z0-9.+_-]+\.tgz$/);
      assert.match(component.content_hash, HEX64);
      const file = bundle[part] = join(dest, component.file);
      const raw = readFileSync(file);
      assert.equal(component.size, raw.length);
      assert.equal(component.sha256, sha256(raw));
      const { entries } = readTarball(file, { strict: true });
      bundle.entries[part] = entries;
      assert.deepEqual(info[part], component);
      assert.equal(component.content_hash, canonicalDigest(new Map([...entries].map(([k, v]) => [k, v.toString('utf8')]))));
      for (const [name, data] of entries) {
        assert.doesNotMatch(name, /(^|\/)(?:node_modules|\.git|\.env|\.kordrun|dist|docs\/tasks)(\/|$)|\.(key|pem|tgz)$/);
        assert.ok(!data.includes(marker), 'untracked data in ' + name);
        if (part === 'client') assert.ok(!name.startsWith('service/'), name);
        else assert.match(name, /^(service|tools)\//);
      }
    }
    assert.equal(readJson(bundle.client + '.json').tarball_sha256, manifest.client.sha256);
    return bundle;
  }
  function verify(bundle, expected, reason) {
    const result = node(dir, env, join(src, 'scripts/release-bundle.mjs'), 'verify', bundle.path, '--expect', expected);
    if (!reason) return success(result);
    assert.ifError(result.error);
    assert.ok(result.status > 0, reason);
  }
  return { dir, src, env, build, verify };
}

test('private release bundle', async t => {
  const f = fixture(t);
  const first = f.build('first'), hash = first.manifest.bundle_hash;
  f.verify(first, hash);
  await t.test('fresh builds match and verification rejects tampering', () => {
    const repeat = f.build('repeat');
    assert.deepEqual(repeat.manifest, first.manifest);
    f.verify(repeat, hash);
    tamper(f, repeat);
  });
  await t.test('installed client supports both providers and incomplete offline PR review', () => clientSmoke(f, first));
  await t.test('extracted server migrates a disposable cluster and serves the owner over HTTPS',
    async t => serverSmoke(t, f, first));
  await t.test('a staged server-only change leaves the client intact and cannot be substituted', () => {
    const asset = 'service/dashboard/app.js';
    appendFileSync(join(f.src, asset), '\n// fixture edit\n');
    runGit(f.src, ['add', asset], f.env);
    const changed = f.build('changed');
    assert.deepEqual(changed.manifest.client, first.manifest.client);
    assert.notEqual(changed.manifest.server.content_hash, first.manifest.server.content_hash);
    assert.notEqual(changed.manifest.bundle_hash, hash);
    f.verify(changed, changed.manifest.bundle_hash);
    serverOnlyUpdate(f, first, changed);
    f.verify(changed, hash, 'wrong trusted identity');
    cpSync(changed.server, first.server);
    f.verify(first, hash, 'mixed releases');
    cpSync(changed.server, join(dirname(first.path), changed.manifest.server.file));
    writeFileSync(first.path, JSON.stringify({ ...first.manifest, server: changed.manifest.server }));
    f.verify(first, hash, 'mixed releases with substituted metadata');
  });
  await t.test('missing staged server grants prevent publishing either archive', () => {
    // Leave the file on disk. A filesystem fallback must not mask a missing index entry.
    const grants = 'service/dashboard-grants.sql';
    runGit(f.src, ['rm', '--cached', '--', grants], f.env);
    assert.ok(existsSync(join(f.src, grants)));
    const dist = join(f.src, 'dist');
    assert.deepEqual(readdirSync(dist), []);
    const failed = runNpm(['run', '--silent', 'release:bundle'], { cwd: f.src, env: f.env });
    assert.ifError(failed.error);
    assert.equal(failed.status, 1, failed.stderr + failed.stdout);
    assert.match(failed.stderr, /server sources differ from the explicit distribution inventory/i);
    assert.deepEqual(readdirSync(dist), []);
  });
});

function serverOnlyUpdate({ dir, env }, first, changed) {
  const prefix = join(dir, 'server-only');
  const home = join(dir, 'client-state');
  const isolated = { ...env, KORDRUN_HOME: home, CODEX_HOME: join(dir, 'codex-only'),
    KORDRUN_AUDIT_HOME: join(dir, 'client-data') };
  success(runNpm(['install', '--global', '--offline', '--ignore-scripts', '--no-fund', '--no-audit',
    '--prefix', prefix, first.client], { cwd: dir, env: isolated }));
  const cli = join(prefix, process.platform === 'win32' ? '' : 'lib', 'node_modules', 'kordrun', 'bin/kordrun.mjs');
  const apply = (bundle, ...args) => node(dir, isolated, cli, 'client', 'apply', '--bundle', bundle.path,
    '--bundle-hash', bundle.manifest.bundle_hash, '--json', ...args);
  const initial = JSON.parse(success(apply(first, '--providers', 'codex')));
  assert.equal(initial.active.release_hash, first.manifest.client.release_hash);
  const snapshot = () => [prefix, home, isolated.CODEX_HOME].map(path => snapshotTree(path));
  const before = snapshot();
  const result = JSON.parse(success(apply(changed)));
  assert.equal(result.outcome, 'unchanged');
  assert.deepEqual(result.details.changes, []);
  assert.deepEqual(snapshot(), before);
  const forged = { ...changed, manifest: first.manifest };
  assert.notEqual(apply(forged).status, 0);
  assert.deepEqual(snapshot(), before);
}

function tamper(f, bundle) {
  const { manifest, path } = bundle;
  const reject = reason => f.verify(bundle, manifest.bundle_hash, reason);
  const sidecar = bundle.client + '.json', legacy = join(f.dir, 'legacy.json');
  renameSync(sidecar, legacy);
  f.verify(bundle, manifest.bundle_hash); // The portable set needs only three files.
  writeFileSync(sidecar, '{}');
  reject('incorrect legacy sidecar');
  cpSync(legacy, sidecar);
  const originalMetadata = readFileSync(path);
  writeFileSync(path, JSON.stringify({ ...manifest, server: { ...manifest.server, file: '../' + manifest.server.file } }));
  reject('unsafe component path');
  writeFileSync(path, originalMetadata);
  for (const [part, target] of [['client', 'bin/kordrun.mjs'], ['server', 'service/dashboard/app.js']]) {
    const file = bundle[part], original = readFileSync(file), metadata = readFileSync(path);
    const missing = join(f.dir, part + '.missing');
    renameSync(file, missing);
    reject('missing ' + part);
    renameSync(missing, file);
    const tar = gunzipSync(original);
    const offset = tar.indexOf(bundle.entries[part].get(target));
    assert.ok(offset > 0);
    tar[offset] ^= 1;
    const forged = gzipSync(tar);
    writeFileSync(file, forged);
    reject('modified bytes in ' + part);
    const digest = sha256(forged);
    if (part === 'client') writeFileSync(sidecar, JSON.stringify({ ...readJson(legacy), tarball_sha256: digest }));
    writeFileSync(path, JSON.stringify({ ...manifest, [part]: { ...manifest[part], size: forged.length, sha256: digest } }));
    reject('modified ' + part + ' after refreshing outer checksums');
    writeFileSync(file, original);
    writeFileSync(path, metadata);
    if (part === 'client') cpSync(legacy, sidecar);
    f.verify(bundle, manifest.bundle_hash);
  }
  // Keep the entire valid server payload and append a traversal or a link.
  const tar = gunzipSync(readFileSync(bundle.server)).subarray(0, -1024);
  for (const entry of [{ name: 'package/../escape' }, { name: 'package/link', type: '2', linkname: '../escape' }]) {
    const bytes = gzipSync(Buffer.concat([tar, buildTar([entry])]));
    writeFileSync(bundle.server, bytes);
    writeFileSync(path, JSON.stringify({ ...manifest, server: { ...manifest.server, size: bytes.length, sha256: sha256(bytes) } }));
    reject('unsafe tar member ' + entry.name);
  }
  assert.ok(!existsSync(join(dirname(path), 'escape')));
}

function clientSmoke({ dir, env }, bundle) {
  const prefix = join(dir, 'prefix'), user = join(dir, 'client home');
  const config = join(user, '.claude'), store = join(user, '.codex', 'kordrun');
  const skills = join(user, '.codex', 'skills'), claude = join(config, 'skills', 'kordrun');
  const home = join(dir, 'managed'), collector = join(dir, 'collector');
  env = { ...env, KORDRUN_AUDIT_HOME: join(dir, 'audit'), KORDRUN_AUDIT_SYNC_HOME: join(dir, 'sync'),
    KORDRUN_COLLECTOR_HOME: collector, KORDRUN_HOME: home, CLAUDE_CONFIG_DIR: config };
  success(runNpm(['install', '--global', '--offline', '--ignore-scripts', '--prefix', prefix, bundle.client], { cwd: dir, env }));
  const installed = join(prefix, process.platform === 'win32' ? '' : 'lib', 'node_modules', 'kordrun');
  assert.equal(readJson(join(installed, 'package.json')).private, true);
  assert.ok(!existsSync(join(installed, 'service')));
  assert.ok(!existsSync(home) && !existsSync(user) && !existsSync(collector));
  const transfer = join(dir, 'transfer');
  mkdirSync(transfer);
  for (const file of [bundle.path, bundle.client, bundle.server]) cpSync(file, join(transfer, basename(file)));
  const verified = JSON.parse(success(node(transfer, env, join(installed, 'scripts/release-bundle.mjs'),
    'verify', 'manifest.json', '--expect', bundle.manifest.bundle_hash)));
  assert.equal(verified.bundle_hash, bundle.manifest.bundle_hash);
  assert.deepEqual(verified.client, bundle.manifest.client);
  assert.deepEqual(verified.server, bundle.manifest.server);
  const { plugin_source_hash: hash, release_hash, collector_version } = bundle.manifest.client;
  assert.equal(readJson(join(installed, 'kordrun-release.json')).release_hash, release_hash);
  assert.equal(collectorVersion(join(installed, 'tools/workflow')), collector_version);
  const cli = (...args) => JSON.parse(success(node(dir, env, join(installed, 'bin/kordrun.mjs'), ...args)));
  const codex = action => cli('codex', action, '--home', user, '--json').components.codex;
  const plugin = (action, ...args) => cli(action, '--home', home, '--json', ...args).components;
  assert.equal(codex('setup').source_hash, hash);
  assert.ok(!existsSync(config) && !existsSync(home) && !existsSync(collector));
  const artifact = join(store, 'releases', hash);
  assert.equal(verifyPlugin(artifact).source_hash, hash);
  const names = ['kordrun-bug', 'kordrun-follow-up', 'kordrun-task'];
  assert.deepEqual(readdirSync(skills).sort(), names);
  for (const name of names) {
    const text = readFileSync(join(skills, name, 'SKILL.md'), 'utf8');
    assert.ok(text.includes('$' + name) && text.includes('--provider codex'));
    assert.match(readFileSync(join(skills, name, 'agents/openai.yaml'), 'utf8'), /allow_implicit_invocation: false/);
    const { protocol, runtime } = JSON.parse(text.trim().split('\n').at(-1));
    assert.equal(protocol, join(artifact, 'docs/CODEX.md'));
    assert.equal(runtime, join(artifact, 'tools/workflow/plugin-runtime.mjs'));
    assert.ok(existsSync(protocol));
    assert.match(success(node(dir, env, runtime, '--help')), /Kordrun runtime/);
  }
  const result = plugin('init', '--config-home', config, '--no-collector');
  assert.equal(result.collector ?? null, null);
  assert.equal(result.plugin.source_hash, hash);
  assert.equal(verifyPlugin(claude).source_hash, hash);
  for (const check of ['status', 'doctor']) {
    assert.equal(codex(check).source_hash, hash);
    assert.equal(plugin(check).plugin.source_hash, hash);
  }
  assert.equal(codex('remove').state, 'absent');
  assert.deepEqual(readdirSync(skills), []);
  assert.equal(plugin('doctor').plugin.source_hash, hash);
  assert.equal(codex('setup').source_hash, hash);
  plugin('remove');
  assert.ok(!existsSync(claude) && !existsSync(collector));
  assert.equal(codex('doctor').source_hash, hash);
  localLookup(env.KORDRUN_AUDIT_SYNC_HOME, cli);

  // The installed CLI must verify its own source before activating rebuilt skills.
  const second = join(dir, 'another user');
  const manifest = join(installed, 'kordrun-release.json'), saved = join(dir, 'saved-manifest.json');
  const before = snapshotTree(join(user, '.codex'));
  renameSync(manifest, saved);
  for (const [action, target] of [['setup', second], ['update', user]]) {
    const run = node(dir, env, join(installed, 'bin/kordrun.mjs'), 'codex', action, '--home', target, '--json');
    assert.equal(run.status, 1, run.stderr + run.stdout);
    const result = JSON.parse(run.stdout);
    assert.equal(result.ok, false);
    assert.ok(result.refusals.some(item => item.reason === 'release-manifest-missing'), run.stdout);
    for (const name of names) assert.ok(!existsSync(join(second, '.codex/skills', name)));
    assert.deepEqual(snapshotTree(join(user, '.codex')), before);
  }
  renameSync(saved, manifest);
  assert.equal(codex('doctor').source_hash, hash);

  appendFileSync(join(installed, 'plugin/docs/CODEX.md'), '\nchanged after installation\n');
  const refused = node(dir, env, join(installed, 'bin/kordrun.mjs'), 'codex', 'setup', '--home', second, '--json');
  assert.equal(refused.status, 1, refused.stderr + refused.stdout);
  assert.equal(JSON.parse(refused.stdout).ok, false);
  assert.ok(!existsSync(join(second, '.codex/skills/kordrun-task')));
}

function localLookup(root, cli) {
  const project = join(root, 'projects/example'), tree = join(project, 'tree');
  const id = '2026-01-02-example', task_path = 'docs/tasks/' + id, task = join(tree, task_path);
  const created_at = '2026-01-02T03:04:05.000Z', head_sha = 'a'.repeat(40), audit_id = randomUUID();
  const write = (dir, path, data) => put(dir, path, JSON.stringify({ schema_version: 1, ...data }));
  write(root, 'layout.json', { kind: 'kordrun-audit-sync-store', machine_id: randomUUID(), created_at });
  write(project, 'project.json', { project: 'example', repository_slug: 'owner/repo' });
  write(tree, 'kordrun-audit-tree.json', { kind: 'kordrun-audit-tree', project: 'example' });
  write(project, 'index/' + id + '.json', { task_path, audit_id, created_at });
  write(project, 'index/--help.json', { task_path: '--help', audit_id: randomUUID(), created_at });
  write(task, 'task.json', { id, created_at, workflow: 'feature' });
  write(task, 'records/000001.json', { sequence: 1, recorded_at: created_at, evidence: null,
    event: { type: 'delivery', state: 'published', pr_url: 'https://github.com/owner/repo/pull/42', head_sha } });
  const before = snapshotTree(root);
  const result = cli('audit', 'find', '--local', '--project', 'example', '--repo', 'owner/repo', '--pr', '42', '--head', head_sha);
  assert.equal(result.source, 'local');
  assert.equal(result.incomplete, true);
  assert.equal(result.ambiguous, null);
  assert.deepEqual(result.warnings.map(x => x.count), [1]);
  assert.deepEqual(result.items.map(x => [x.audit_id, x.delivery_head]), [[audit_id, 'match']]);
  assert.deepEqual(snapshotTree(root), before);
}

async function serverSmoke(t, { dir, env }, bundle) {
  const extracted = await extractTarball(bundle.server, join(dir, 'unpacked'));
  const service = join(extracted, 'service');
  const pkg = readJson(join(service, 'package.json'));
  assert.equal(pkg.private, true);
  assert.equal(pkg.scripts, undefined);
  const lock = readJson(join(service, 'package-lock.json'));
  assert.equal(lock.packages['node_modules/pg'].version, pkg.dependencies.pg);
  const ctx = await setupPostgres({ dashboard: true });
  if (ctx.skip) return t.skip(ctx.skip);
  t.after(() => ctx.teardown());
  assert.equal(ctx.mode, 'cluster');
  cpSync(join(SERVICE_DIR, 'node_modules'), join(service, 'node_modules'), { recursive: true, dereference: true });
  assert.equal(readJson(join(service, 'node_modules/pg/package.json')).version, pkg.dependencies.pg);
  const migrate = (...args) => JSON.parse(success(node(dir, { ...env, KORDRUN_AUDIT_CENTRAL_FILE: ctx.centralFile },
    join(service, 'bin/kordrun-audit.mjs'), 'migrate', '--schema', ctx.schema, ...args)));
  const expected = readdirSync(join(SERVICE_DIR, 'migrations')).filter(name => name.endsWith('.sql'))
    .map(name => Number(name.split('_')[0])).sort((a, b) => a - b);
  assert.deepEqual(migrate('--status').pending.map(row => row.version), expected);
  assert.deepEqual(migrate().applied_now.map(row => row.version), expected);
  const status = migrate('--status');
  assert.equal(status.ok, true);
  assert.deepEqual(status.pending, []);
  assert.deepEqual(status.applied.map(row => row.version), expected);
  await applyDashboardGrants(ctx, service);

  const { scratch, schema, database: { host, port, name, sslmode } } = ctx;
  const { client, ca, pinFile } = certificates(scratch);
  const listen_port = await freePort(), origin = 'https://127.0.0.1:' + listen_port;
  const settings = join(scratch, 'dashboard.json');
  writeFileSync(settings, JSON.stringify({
    schema_version: 1,
    database: { host, port, name, schema, sslmode, app_user: 'dashboard_reader', app_password_file: join(scratch, 'dashboard.pass') },
    service: { listen_host: '127.0.0.1', listen_port,
      tls_cert_file: join(scratch, 'localhost.pem'), tls_key_file: join(scratch, 'localhost.key') },
  }), { mode: 0o600 });
  const child = spawn(process.execPath, [join(service, 'bin/kordrun-dashboard.mjs')], {
    cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...env, KORDRUN_DASHBOARD_SETTINGS: settings, KORDRUN_DASHBOARD_SCOPE: 'all-projects',
      KORDRUN_DASHBOARD_CLIENT_CA: join(scratch, 'ca.pem'), KORDRUN_DASHBOARD_OWNER_PIN: pinFile,
      KORDRUN_DASHBOARD_ORIGIN: origin },
  });
  const closed = once(child, 'close');
  let error = '';
  child.stderr.on('data', chunk => { error += chunk; });
  try {
    const ready = Promise.race([once(child.stdout, 'data'), closed.then(() => { throw new Error('Dashboard exited. ' + error); })]);
    const [message] = await withTimeout(ready, 30000, 'dashboard startup');
    assert.match(message.toString(), /dashboard listening/i);
    const response = await new Promise((resolve, reject) => {
      const req = get(origin + '/app.js', { agent: false, ca, servername: 'localhost', ...client }, resolve);
      req.on('error', reject);
      req.setTimeout(15000, () => req.destroy(new Error('Dashboard asset timed out')));
    });
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    assert.equal(response.statusCode, 200);
    assert.match(response.headers['content-type'], /^text\/javascript/);
    assert.deepEqual(Buffer.concat(chunks), readFileSync(join(service, 'dashboard/app.js')));
  } finally {
    child.kill();
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    try { await closed; } finally { clearTimeout(force); }
  }
}
