// Repository-only release orchestration. No npm publication, tag writes or
// execution of files from a release. The workflow builds before supplying a token.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { github, publishDraft } from './release-draft.mjs';
import { releaseNotes } from './release-notes.mjs';

const verifier = fileURLToPath(new URL('./release-bundle.mjs', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const hex = /^[a-f0-9]{64}$/;

function validateTag(tag) {
  const match = typeof tag === 'string' && tag.length <= 128 &&
    /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/.exec(tag);
  if (!match || tag.endsWith('.lock') || match[4]?.split('.').some(id => !id || /^0\d+$/.test(id))) {
    throw new Error('Expected vMAJOR.MINOR.PATCH with optional SemVer prerelease and no build metadata or .lock suffix.');
  }
}

function checkout(cwd) {
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (git('status', '--porcelain', '--untracked-files=normal')) throw new Error('Expected a clean checkout.');
  return git('rev-parse', 'HEAD').trim();
}

function dispatch(env, cwd) {
  validateTag(env.RELEASE_TAG);
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REPOSITORY !== 'mmihaylov94/kordrun' ||
      env.GITHUB_REF !== 'refs/heads/main' || !['preview', 'draft'].includes(env.RELEASE_MODE) ||
      !/^[1-9]\d*$/.test(env.GITHUB_RUN_ID) || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA) ||
      checkout(cwd) !== env.GITHUB_SHA) throw new Error('Expected manual dispatch at the pinned main revision.');
}

function checks(env) {
  for (const os of ['LINUX', 'WINDOWS']) {
    if (env[os + '_RESULT'] !== 'success' || env[os + '_SHA'] !== env.GITHUB_SHA ||
        env[os + '_RUN'] !== env.GITHUB_RUN_ID || !hex.test(env[os + '_HASH']) ||
        env[os + '_HASH'] !== env.LINUX_HASH) throw new Error('Missing or inconsistent ' + os + ' evidence.');
  }
}

// Load just the four build products once. Verify an isolated copy of those
// buffers so later changes to dist cannot affect the checksums or uploads.
function bundleAssets(cwd, hash) {
  if (!hex.test(hash)) throw new Error('Supply the independently trusted bundle hash.');
  const folder = join(cwd, 'dist', 'bundle-' + hash);
  const assets = new Map();
  function load(name) {
    if (typeof name !== 'string' || !/^kordrun-[\w.+-]+\.tgz(?:\.json)?$/.test(name) && name !== 'manifest.json') {
      throw new Error('Invalid asset name.');
    }
    const path = join(folder, name);
    if (!lstatSync(path).isFile()) throw new Error('Expected a regular release file.');
    const bytes = readFileSync(path);
    assets.set(name, bytes);
    return bytes;
  }
  const { client, server } = JSON.parse(load('manifest.json'));
  load(client.file);
  load(client.file + '.json');
  load(server.file);
  const work = mkdtempSync(join(tmpdir(), 'kordrun-assets-'));
  try {
    for (const [name, bytes] of assets) writeFileSync(join(work, name), bytes, { flag: 'wx' });
    execFileSync(process.execPath, [verifier, 'verify', join(work, 'manifest.json'), '--expect', hash], {
      cwd, windowsHide: true, stdio: 'pipe',
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(path|systemroot|temp|tmp|tmpdir)$/i.test(key))),
    });
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
  return assets;
}

async function prepare(options) {
  const assets = bundleAssets(options.cwd, options.hash);
  const notes = await releaseNotes(options);
  assets.set('RELEASE_NOTES.md', Buffer.from(notes));
  const sums = [...assets.keys()].sort().map(name => sha256(assets.get(name)) + '  ' + name + '\n').join('');
  assets.set('SHA256SUMS', Buffer.from(sums));
  return { notes, assets };
}

export async function runRelease(env, request = fetch, cwd = process.cwd()) {
  dispatch(env, cwd);
  checks(env);
  const { RELEASE_TAG: tag, GITHUB_SHA: sha, GITHUB_RUN_ID: runId, LINUX_HASH: hash } = env;
  const api = github(env.GITHUB_TOKEN, request);
  const result = await prepare({ api, tag, sha, runId, hash, cwd });
  if (env.RELEASE_MODE === 'draft') {
    await publishDraft({ api, tag, sha, runId, ...result });
  } else if ((await api.get('/git/ref/heads/main')).object?.sha !== sha) {
    throw new Error('Main moved. Start a new preview.');
  }
  return result;
}

async function main([mode, tag, hash, ...extra]) {
  const env = { ...process.env };
  // Do not pass the workflow credential to any subprocess, including Git.
  delete process.env.GITHUB_TOKEN;
  if (mode === 'local' && !extra.length) {
    validateTag(tag);
    const cwd = process.cwd();
    const result = await prepare({ api: null, tag, sha: checkout(cwd), runId: null, hash, cwd });
    console.log(result.notes, result.assets.get('SHA256SUMS').toString());
    return;
  }
  if (mode === 'validate') return dispatch(env, process.cwd());
  if (!env.GITHUB_TOKEN || mode !== env.RELEASE_MODE || tag !== undefined) throw new Error('Invalid release command.');
  const { notes, assets } = await runRelease(env);
  appendFileSync(env.GITHUB_STEP_SUMMARY, notes + '\n## Assets\n\n```text\n' +
    assets.get('SHA256SUMS') + '```\n\nSHA256SUMS digest `' + sha256(assets.get('SHA256SUMS')) + '`\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    // Avoid leaking GitHub response text, child output or local paths to public logs.
    console.error('Release preparation failed. Check the tag, source, gates and files. Inspect any draft before retrying. See docs/RELEASE.md.');
    if (Number.isInteger(error.status)) console.error('GitHub HTTP status ' + error.status);
    process.exitCode = 1;
  });
}
