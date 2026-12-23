// Only the transport is synthetic. Use a disposable Git history and real offline package bytes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { runRelease } from '../scripts/release-automation.mjs';
import { github as transport, publishDraft } from '../scripts/release-draft.mjs';
import { put, REPO, runGit, sha256, tempDir } from './config-fixtures.mjs';
import { npmEnvironment, runNpm } from './kordrun-fixtures.mjs';

const repository = 'mmihaylov94/kordrun';
const tag = 'v1.2.3-rc.1';
const stamp = '2026-01-01T00:00:00Z';

function fixture(t) {
  const root = tempDir(t, 'kr-release-'), home = join(root, 'home'), cwd = join(root, 'source');
  mkdirSync(home);
  const env = {
    ...Object.fromEntries(Object.entries(npmEnvironment(root)).filter(([key]) =>
      /^(npm_.*|path|pathext|comspec|systemroot|windir|tmp|temp|tmpdir|lang)$/i.test(key))),
    HOME: home, USERPROFILE: home, APPDATA: join(home, 'roaming'), LOCALAPPDATA: join(home, 'local'),
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Fixture', GIT_COMMITTER_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  for (const path of runGit(REPO, ['ls-files', '-z'], env).split('\0').filter(Boolean)) {
    put(cwd, path, readFileSync(join(REPO, path)));
  }
  const git = (...args) => runGit(cwd, args, env).trim();
  git('init', '-q', '--initial-branch=main');
  git('add', '-f', '.');
  function commit(message) {
    git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  }
  const base = commit('private base subject'), change = commit('private change subject');
  const head = commit('private head subject');
  git('tag', '-a', 'v1.0.0', '-m', 'base', base);
  git('tag', 'v1.1.0-beta.1', change);

  const build = runNpm(['run', '--silent', 'release:bundle'], { cwd, env });
  assert.ifError(build.error);
  assert.equal(build.status, 0, build.stderr + build.stdout);
  const { manifest, client, server, bundle_hash: hash } = JSON.parse(build.stdout);
  const dir = dirname(join(cwd, manifest));
  const options = {
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_SHA: head, GITHUB_RUN_ID: '987', GITHUB_TOKEN: 'fake-token',
    RELEASE_TAG: tag, RELEASE_MODE: 'draft', LINUX_RESULT: 'success', WINDOWS_RESULT: 'success',
    LINUX_SHA: head, WINDOWS_SHA: head, LINUX_RUN: '987', WINDOWS_RUN: '987', LINUX_HASH: hash, WINDOWS_HASH: hash,
  };
  const run = (api, overrides) => runRelease({ ...options, ...overrides }, api.request, cwd);
  return { run, cwd, env, git, head, base, change, dir, hash, files: ['manifest.json', client.file, client.file + '.json', server.file] };
}

function github(head, expectedTag = tag) {
  const state = {
    head, releases: [], pulls: new Map(), lookups: [], uploads: [], writes: [], reads: [], tagExists: false,
  };
  const page = (rows, url) => {
    assert.equal(url.searchParams.get('per_page'), '100');
    assert.match(url.searchParams.get('page') ?? '', /^[1-9]\d*$/);
    const start = (Number(url.searchParams.get('page')) - 1) * 100;
    return Response.json(rows.slice(start, start + 100));
  };
  state.request = async (input, { method, headers, body, redirect }) => {
    const url = new URL(input);
    const prefix = '/repos/' + repository;
    const path = url.pathname.slice(prefix.length);
    const key = method + ' ' + path;
    if (method !== 'GET') state.writes.push(key);
    assert.equal(redirect, 'manual');
    if (url.origin === 'https://release-assets.githubusercontent.com') {
      assert.equal(headers?.Authorization, undefined);
      const id = Number(url.pathname.slice(1));
      state.reads.push(id);
      return new Response(state.uploads[id - 1].bytes);
    }
    assert.equal(headers.Authorization, 'Bearer fake-token');
    assert.ok(url.pathname.startsWith(prefix + '/'));
    assert.equal(url.origin, key === 'POST /releases/42/assets' ? 'https://uploads.github.com' : 'https://api.github.com');
    const lookup = /^GET \/commits\/([0-9a-f]{40})\/pulls$/.exec(key);
    if (lookup) {
      assert.equal(headers['X-GitHub-Api-Version'], '2026-03-10');
      state.lookups.push(lookup[1]);
      return page(state.pulls.get(lookup[1]) ?? [], url);
    }
    switch (key) {
      case 'GET /git/ref/heads/main':
        return Response.json({ object: { sha: state.head } });
      case 'GET /git/ref/tags/' + expectedTag:
        return state.tagExists ? Response.json({ object: { sha: head } }) : new Response(null, { status: 404 });
      case 'GET /releases':
        return page(state.releases, url);
      case 'POST /releases': {
        assert.ok(!state.releases.some(item => item.id === 42), 'attempted second POST /releases');
        const release = { ...JSON.parse(body), id: 42 };
        assert.equal(release.draft, true);
        assert.equal(release.name, 'INCOMPLETE — ' + expectedTag);
        assert.equal(release.target_commitish, head);
        assert.equal(release.tag_name, expectedTag);
        assert.equal(release.prerelease, expectedTag === tag);
        if (state.crlfCreate) release.body = release.body.replaceAll('\n', '\r\n');
        state.releases.unshift(release);
        return Response.json(release, { status: 201 });
      }
      case 'GET /releases/42':
        return Response.json(state.releases[0]);
      case 'PATCH /releases/42': {
        const changes = JSON.parse(body);
        assert.equal(changes.draft, true);
        assert.equal(new Set(state.reads).size, 6, 'all assets downloaded before removing the warning');
        state.patch = changes;
        const release = Object.assign(state.releases[0], changes);
        if (state.crlfFinish) release.body = release.body.replaceAll('\n', '\r\n');
        if (state.loseResponse) throw new Error('Lost PATCH response');
        return Response.json({ ...release, ...state.patchResponse });
      }
      case 'GET /releases/42/assets':
        return page(state.uploads.map(item => item.meta), url);
      case 'POST /releases/42/assets': {
        state.readsBeforeUpload ??= [...state.reads];
        const id = state.uploads.length + 1;
        if (state.interrupt === id) return new Response(null, { status: 502 });
        const name = url.searchParams.get('name');
        assert.ok(!state.uploads.some(item => item.meta.name === name), 'duplicate upload');
        const meta = { id, name, size: body.length, state: 'uploaded', digest: 'sha256:' + sha256(body) };
        if (state.moveAfter === id) state.head = 'f'.repeat(40);
        state.uploads.push({ meta, bytes: Buffer.from(body) });
        return Response.json(meta, { status: 201 });
      }
      default: {
        assert.match(key, /^GET \/releases\/assets\/\d+$/);
        assert.equal(headers.Accept, 'application/octet-stream');
        const id = Number(path.split('/').at(-1));
        return Response.redirect('https://release-assets.githubusercontent.com/' + id);
      }
    }
  };
  return state;
}

function checkAssets(f, { assets, notes }) {
  const files = [...f.files, 'RELEASE_NOTES.md'];
  assert.deepEqual([...assets.keys()].sort(), [...files, 'SHA256SUMS'].sort());
  for (const name of f.files) assert.deepEqual(assets.get(name), readFileSync(join(f.dir, name)));
  assert.deepEqual(assets.get('RELEASE_NOTES.md'), Buffer.from(notes));
  assert.deepEqual(assets.get('SHA256SUMS').toString().trimEnd().split('\n').sort(),
    files.map(name => sha256(assets.get(name)) + '  ' + name).sort());
}

function checkPatch(api, head, version, prerelease, { notes, assets }) {
  assert.deepEqual(api.patch, {
    draft: true, tag_name: version, target_commitish: head, prerelease, name: version,
    body: notes + '\n<!-- kordrun run=987 sums=' + sha256(assets.get('SHA256SUMS')) + ' -->',
  });
}

test('only the manually requested main draft gets write permission, separate from PR checks', () => {
  const workflow = name => readFileSync(join(REPO, '.github/workflows/' + name + '.yml'), 'utf8').replace(/\r\n/g, '\n');
  const ci = workflow('workflow-tools'), release = workflow('release');
  assert.match(ci, /^  pull_request:/m);
  assert.match(ci, /^  workflow_call:/m);
  assert.doesNotMatch(ci, /contents: write|release-automation|release\.yml|pull_request_target/);
  assert.deepEqual([...release.split('\npermissions:')[0].matchAll(/^  ([\w-]+):/gm)].map(m => m[1]), ['workflow_dispatch']);
  assert.match(release, /default: preview/);
  assert.match(release, /uses: \.\/\.github\/workflows\/workflow-tools\.yml/);
  assert.doesNotMatch(release, /persist-credentials: true|secrets: inherit|download-artifact|npm publish/);
  const [before, draft] = release.split('\n  draft:\n');
  assert.doesNotMatch(before, /: write/);
  assert.match(draft, /contents: write/);
  for (const [mode, job] of [['preview', before.split('\n  preview:\n')[1]], ['draft', draft]]) {
    for (const guard of ["github.event_name == 'workflow_dispatch'", "github.ref == 'refs/heads/main'",
      "github.repository == '" + repository + "'", "inputs.mode == '" + mode + "'", "needs.checks.result == 'success'",
      "needs.evidence.result == 'success'",
      'ref: ${{ github.sha }}', 'persist-credentials: false', 'fetch-depth: 0', 'run: npm run release:bundle',
      'run: node scripts/release-automation.mjs ' + mode]) assert.ok(job.includes(guard), mode + ' requires ' + guard);
    for (const os of ['linux', 'windows']) {
      for (const field of ['result', 'sha', 'run', 'hash']) {
        const name = os + '_' + field;
        assert.ok(job.includes(name.toUpperCase() + ': ${{ needs.checks.outputs.' + name + ' }}'));
      }
    }
  }
});

test('release from a verified main snapshot', async t => {
  const f = fixture(t);
  const { base, head, change, run } = f;

  await t.test('offline preview accepts stable SemVer, labels its limits and requires the trusted bundle hash', () => {
    const local = hash => spawnSync(process.execPath, [
      join(REPO, 'scripts/release-automation.mjs'), 'local', 'v1.2.3', hash,
    ], { cwd: f.cwd, env: f.env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    const good = local(f.hash);
    assert.ifError(good.error);
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /Local preview only/);
    assert.ok(good.stdout.includes(f.hash) && good.stdout.includes(head));
    assert.doesNotMatch(good.stdout, /private head subject|\/actions\/runs\//);
    assert.equal(local('1'.repeat(64)).status, 1);
  });

  await t.test('rejects invalid input and stale evidence before any write', async () => {
    const badTags = ['1.2.3', 'v1.2', 'v1.2.3+build', 'v1.2.3-rc+meta', 'v01.2.3', 'v1.2.3-01',
      'v1.2.3-rc..1', 'v1.2.3-rc.lock', 'v1.2.3-', 'v1.2.3\n', 'v1.2.3;exit', 'v1.2.3/foo'];
    const cases = [
      ...badTags.map(RELEASE_TAG => ({ RELEASE_TAG })),
      { RELEASE_MODE: 'publish' }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_EVENT_NAME: 'push' },
      { GITHUB_REPOSITORY: 'fork/kordrun' }, { GITHUB_REF: 'refs/heads/feature' }, { GITHUB_REF: 'refs/tags/' + tag },
      { GITHUB_SHA: base, LINUX_SHA: base, WINDOWS_SHA: base },
      { LINUX_RESULT: 'failure' }, { WINDOWS_RESULT: 'cancelled' }, { WINDOWS_RESULT: 'skipped' },
      { LINUX_SHA: change }, { WINDOWS_SHA: base }, { LINUX_RUN: '986' }, { WINDOWS_RUN: '' },
      { WINDOWS_HASH: 'b'.repeat(64) }, { LINUX_HASH: '', WINDOWS_HASH: '' },
      { WINDOWS_HASH: 'a'.repeat(64), LINUX_HASH: 'a'.repeat(64) },
    ];
    for (const options of cases) {
      const api = github(options.GITHUB_SHA ?? head);
      await assert.rejects(run(api, options), error => error.code !== 'ERR_ASSERTION', JSON.stringify(options));
      assert.deepEqual(api.writes, [], JSON.stringify(options));
    }
  });

  await t.test('first preview resolves paginated commit associations without merge_commit_sha', async () => {
    const api = github(head);
    const pr = { number: 12, title: 'Improve tooling', base: { ref: 'main' }, merged_at: stamp };
    api.pulls.set(base, [
      { ...pr, number: 14, merged_at: null, title: 'Closed without merge' },
      { ...pr, number: 17, base: { ref: 'other' }, title: 'Different base' },
    ]);
    api.pulls.set(change, [pr]);
    api.pulls.set(head, [
      ...Array(99).fill(pr), { ...pr, number: 16 },
      { ...pr, number: 16 },
      { ...pr, number: 13, title: 'unsafe\n@owner [link](https://bad.invalid)' },
      { ...pr, number: 15, title: 'secret token' },
    ]);
    const preview = await run(api, { RELEASE_MODE: 'preview' });
    assert.deepEqual(api.lookups, [base, change, head, head]);
    checkAssets(f, preview);
    const { notes } = preview;
    assert.match(notes, /First release/);
    assert.ok(notes.includes('/commit/' + base));
    assert.ok(!notes.includes('/commit/' + change));
    assert.doesNotMatch(notes, /\/pull\/(14|17)\)|Different base/);
    assert.equal(notes.match(/Improve tooling/g)?.length, 2);
    assert.equal(notes.match(/\/pull\/16\) Improve tooling/g)?.length, 1);
    assert.equal(notes.match(/\/pull\/12\)/g)?.length, 1);
    assert.deepEqual([...notes.matchAll(/\/pull\/(\d+)\)/g)].map(m => m[1]), ['12', '13', '15', '16']);
    assert.doesNotMatch(notes, /private (base|change|head) subject|unsafe|@owner|bad\.invalid|secret token|Closed without merge|fake-token/);
    assert.ok(notes.includes(f.hash) && notes.includes(head) && notes.includes('/actions/runs/987'));
    assert.match(notes, /0004/);
    assert.match(notes, /dashboard grants/i);
    assert.match(notes, /release-bundle\.mjs verify/);
    assert.deepEqual(api.writes, []);
  });

  await t.test('subsequent preview uses the latest published ancestor, including prereleases', async () => {
    const api = github(head);
    api.releases = [
      { draft: true, tag_name: 'v1.1.1' },
      { draft: false, tag_name: 'v1.0.0', published_at: stamp },
      { draft: false, prerelease: true, tag_name: 'v1.1.0-beta.1', published_at: '2026-02-01T00:00:00Z' },
    ];
    const { notes } = await run(api, { RELEASE_MODE: 'preview' });
    assert.deepEqual(api.lookups, [head]);
    assert.ok(notes.includes('/commit/' + change) && !notes.includes(base));
    assert.doesNotMatch(notes, /First release|dashboard grants|Server migrations/i);
    api.releases.pop();
    const earlier = await run(api, { RELEASE_MODE: 'preview' });
    assert.ok(earlier.notes.includes('/commit/' + base) && earlier.notes.includes('/commit/' + change));
    api.releases.push({ draft: false, tag_name: 'v9.9.9', published_at: stamp });
    await assert.rejects(run(api), /published release/);
    assert.deepEqual(api.writes, []);
  });

  await t.test('local tampering blocks draft creation', async () => {
    for (const name of f.files) {
      const file = join(f.dir, name), original = readFileSync(file);
      const api = github(head);
      try {
        writeFileSync(file, 'changed');
        await assert.rejects(run(api));
        assert.deepEqual(api.writes, []);
      } finally { writeFileSync(file, original); }
    }
  });

  await t.test('main movement, existing tags, published releases and foreign drafts block writes', async () => {
    for (const conflict of [
      { head: base }, { tagExists: true },
      { releases: [{ id: 21, draft: true, tag_name: tag, name: tag, target_commitish: base }] },
    ]) {
      const api = Object.assign(github(head), conflict);
      await assert.rejects(run(api), error => error.code !== 'ERR_ASSERTION');
      assert.deepEqual(api.writes, []);
    }
  });

  await t.test('main advancing after upload leaves the draft incomplete', async () => {
    const api = github(head);
    api.moveAfter = 1;
    await assert.rejects(run(api), /Main moved/);
    assert.deepEqual(api.writes, ['POST /releases', 'POST /releases/42/assets']);
    assert.match(api.releases[0].name, /^INCOMPLETE/);
  });

  await t.test('retry verifies existing bytes, completes only this run and leaves a complete draft unchanged', async () => {
    const api = github(head);
    api.interrupt = 3;
    await assert.rejects(run(api), /502/);
    const [release] = api.releases;
    assert.match(release.name, /^INCOMPLETE/);
    assert.equal(api.uploads.length, 2);
    api.interrupt = null;
    api.writes.length = 0;
    await assert.rejects(run(api, { GITHUB_RUN_ID: '988', WINDOWS_RUN: '988', LINUX_RUN: '988' }), /Conflicting/);
    const first = api.uploads[0];
    first.bytes[0] ^= 1;
    await assert.rejects(run(api), /asset/);
    first.bytes[0] ^= 1;
    first.meta.state = 'starter';
    await assert.rejects(run(api), /asset/);
    first.meta.state = 'uploaded';
    const second = api.uploads[1];
    const digest = second.meta.digest;
    second.meta.digest = 'sha256:' + '0'.repeat(64);
    await assert.rejects(run(api), /asset/);
    second.meta.digest = digest;
    assert.deepEqual(api.writes, []);

    api.reads.length = 0;
    api.readsBeforeUpload = null;
    const complete = await run(api);
    assert.deepEqual(api.readsBeforeUpload.sort(), [1, 2]);
    checkAssets(f, complete);
    assert.equal(api.releases.length, 1);
    assert.equal(release.draft, true);
    assert.equal(release.name, tag);
    assert.ok(release.body.startsWith(complete.notes));
    assert.ok(release.body.includes(sha256(complete.assets.get('SHA256SUMS'))));
    assert.deepEqual(api.writes, [...Array(4).fill('POST /releases/42/assets'), 'PATCH /releases/42']);
    assert.deepEqual(new Map(api.uploads.map(({ meta, bytes }) => [meta.name, bytes])), complete.assets);

    api.writes.length = 0;
    api.reads.length = 0;
    await run(api);
    assert.equal(new Set(api.reads).size, 6);
    api.uploads.push({ meta: { ...first.meta, name: 'extra' } });
    await assert.rejects(run(api), /asset/);
    api.uploads.pop();
    api.uploads.pop();
    await assert.rejects(run(api), /Missing release assets/);
    assert.deepEqual(api.writes, []);
    checkPatch(api, head, tag, true, complete);
  });

  await t.test('stable draft pins the full PATCH to the original release and main SHA', async () => {
    const stable = 'v1.2.3', api = github(head, stable);
    const complete = await run(api, { RELEASE_TAG: stable });
    assert.equal(api.writes.at(-1), 'PATCH /releases/42');
    checkPatch(api, head, stable, false, complete);
  });

  // Reuse the same verified bytes while varying only GitHub's replies.
  const prepared = await run(github(head), { RELEASE_MODE: 'preview' });
  const submit = api => publishDraft({
    api: transport('fake-token', api.request), tag, sha: head, runId: '987', ...prepared,
  });

  async function expectConflict(api, message = /Conflicting/i) {
    const before = structuredClone(api.releases);
    api.writes.length = 0;
    await assert.rejects(submit(api), message);
    assert.deepEqual(api.writes, []);
    assert.deepEqual(api.releases, before);
  }

  for (const stage of ['interrupted upload', 'lost PATCH response']) {
    for (const edit of ['changed', 'missing']) {
      await t.test(stage + ' with ' + edit + ' tag refuses a second draft', async () => {
        const api = github(head);
        if (stage === 'interrupted upload') {
          api.interrupt = 3;
          await assert.rejects(submit(api), /502/);
          assert.equal(api.uploads.length, 2);
          api.interrupt = null;
        } else {
          api.crlfFinish = api.loseResponse = true;
          await assert.rejects(submit(api), /Lost PATCH response/);
          assert.equal(api.releases[0].name, tag);
          api.loseResponse = false;
        }
        assert.equal(api.releases.length, 1);
        if (edit === 'changed') api.releases[0].tag_name = 'v9.9.9';
        else delete api.releases[0].tag_name;
        await expectConflict(api);
      });
    }
  }

  const marker = '<!-- kordrun run=987 sums=' + 'a'.repeat(64) + ' -->';
  const sameRun = { id: 11, draft: true, tag_name: 'v1.2.0', body: 'Other notes\r\n' + marker };
  const sameTag = { id: 12, draft: true, tag_name: tag, body: marker.replace('987', '988') };

  await t.test('a trailing run marker detects drift even with a different checksum', async () => {
    const api = github(head);
    api.releases = [sameRun];
    await expectConflict(api);
  });

  for (const [kind, first, last] of [
    ['same tag', sameTag, { ...sameTag, id: 13 }],
    ['same run', sameRun, { ...sameRun, id: 13, tag_name: 'v1.2.1' }],
    ['separate tag and run', sameTag, sameRun],
  ]) {
    await t.test('ambiguous ' + kind + ' matches across release pages block writes', async () => {
      const api = github(head);
      const others = Array.from({ length: 99 }, (_, i) => ({ id: i + 100, draft: true, tag_name: 'v0.0.' + i }));
      api.releases = [first, ...others, last];
      await expectConflict(api, /Multiple|ambiguous/i);
    });
  }

  await t.test('unrelated run IDs and embedded or malformed markers allow a new draft', async () => {
    const api = github(head);
    api.releases = [
      marker.replace('987', '9870'), marker.replace('987', '1987'),
      'Notes\n' + marker + '\nMore notes', marker.replace('sums=a', 'sums=x'),
    ].map((body, i) => ({ id: i + 1, draft: true, tag_name: 'v0.0.' + i, body }));
    assert.equal(await submit(api), 42);
    assert.deepEqual(api.writes, ['POST /releases', ...Array(6).fill('POST /releases/42/assets'), 'PATCH /releases/42']);
  });

  await t.test('CRLF on create, refresh and pending retry preserves the uploaded bytes', async () => {
    const api = github(head);
    api.crlfCreate = true;
    api.interrupt = 3;
    await assert.rejects(submit(api), /502/);
    assert.equal(api.uploads.length, 2);
    api.interrupt = null;
    api.writes.length = 0;
    assert.equal(await submit(api), 42);
    assert.deepEqual(api.writes, [...Array(4).fill('POST /releases/42/assets'), 'PATCH /releases/42']);
    assert.deepEqual(new Map(api.uploads.map(({ meta, bytes }) => [meta.name, bytes])), prepared.assets);
    checkPatch(api, head, tag, true, prepared);
  });

  for (const lost of [false, true]) {
    await t.test('CRLF after six uploads permits read-only retry with ' + (lost ? 'lost' : 'received') + ' PATCH response', async () => {
      const api = github(head);
      api.crlfFinish = true;
      api.loseResponse = lost;
      if (lost) await assert.rejects(submit(api), /Lost PATCH response/);
      else assert.equal(await submit(api), 42);
      assert.equal(api.writes.at(-1), 'PATCH /releases/42');
      api.writes.length = api.reads.length = 0;
      assert.equal(await submit(api), 42);
      assert.deepEqual(api.writes, []);
      assert.deepEqual(api.reads.sort(), [1, 2, 3, 4, 5, 6]);
    });
  }

  await t.test('pending retry refuses all body changes beyond CRLF and metadata drift before writing', async () => {
    const api = github(head);
    api.interrupt = 1;
    await assert.rejects(submit(api), /502/);
    const [pending] = api.releases;
    const { body } = pending;
    api.writes.length = 0;
    for (const changes of [
      { body: undefined }, { body: null }, { body: [body] }, { body: body.replace('\n', '\r') },
      { body: body + '\r' }, { body: body + ' ' }, { body: body + '\n' }, { body: body.replace('\n', ' \r\n') },
      { body: body.replace('run=987', 'run=988') }, { body: body.replace(/sums=\w+/, 'sums=' + '0'.repeat(64)) },
      { draft: false }, { name: pending.name + ' ' }, { target_commitish: base }, { prerelease: false },
    ]) {
      api.releases = [{ ...pending, ...changes }];
      await assert.rejects(submit(api), /Conflicting/);
      assert.deepEqual(api.writes, []);
    }
  });

  await t.test('PATCH must return the same draft ID and every expected field', async () => {
    for (const changes of [
      { id: 43 }, { draft: false }, { tag_name: 'v1.2.3' }, { target_commitish: base },
      { prerelease: false }, { name: tag + ' ' }, { body: undefined }, { body: 'edited' },
    ]) {
      const api = github(head);
      api.patchResponse = changes;
      await assert.rejects(submit(api), /Conflicting/, JSON.stringify(changes));
      assert.equal(api.writes.at(-1), 'PATCH /releases/42');
    }
  });

  await t.test('a published release prevents writing even when the API tag lookup returns 404', async () => {
    f.git('tag', tag, change);
    const api = github(head);
    api.releases = [{ id: 21, draft: false, tag_name: tag, published_at: stamp }];
    await assert.rejects(run(api), /Conflicting|already exists/);
    assert.deepEqual(api.writes, []);
  });
});
