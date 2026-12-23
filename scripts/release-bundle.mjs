#!/usr/bin/env node
// Build from one index snapshot. Verification uses only these trusted tools, the
// manifest and its sibling archives, never Git, npm, or code from the archives.
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { canonicalDigest, renameWithRetry } from './plugin-package.mjs';
import { buildRelease, releaseSummary } from './release-pack.mjs';
import { SERVER_FILES, checkServer, serverArchive } from './release-server.mjs';
import { MAX_FILE_BYTES, canonicalText, isSafeName, serializeManifest, tarballName, verifyPackage } from '../tools/cli/release.mjs';
import { checkTarball, readTarball } from '../tools/cli/tar.mjs';
import { parseJson } from '../tools/workflow/config-json.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const HEX = /^[0-9a-f]{64}$/;
const serverName = hash => 'kordrun-server-' + hash.slice(0, 12) + '.tgz';
const clean = dir => rmSync(dir, { recursive: true, force: true, maxRetries: 5 });

function writeFiles(dir, entries) {
  for (const [name, data] of entries) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { flag: 'wx' });
  }
}

// The existing plugin and collector verifiers already require their own runtime
// inventories. Check the remaining entry points, CLI and provider definitions
// explicitly, so a deleted tracked module cannot silently become a new release.
const manager = ['client', 'client-package', 'client-providers'].map(name => 'tools/cli/' + name + '.mjs');
const requiredClient = [
  'bin/kordrun.mjs', 'tools/cli/permission-profile.v1.json',
  'tools/workflow/codex-source.mjs', 'tools/workflow/codex-usage.mjs', 'tools/workflow/sync-launcher.mjs',
  ...[
    'audit-local-store', 'audit-local', 'audit-review', 'audit-view', 'codex', 'collector-systemd',
    'compat', 'errors', 'health-probe', 'lifecycle', 'main', 'monitor-core', 'monitor-local',
    'monitor-report', 'monitor-ui-client', 'monitor-ui', 'monitor-usage', 'monitor', 'permissions-settings',
    'permissions', 'release', 'review-access', 'review-mcp', 'state', 'sync-launcher-cli', 'tar',
  ].map(name => 'tools/cli/' + name + '.mjs'),
  ...['plugin-package', 'release-pack', 'release-bundle', 'release-server'].map(name => 'scripts/' + name + '.mjs'),
  'plugin/hooks/hooks.json',
  ...['AUDIT', 'CODEX', 'FOLLOW_UP', 'OUTCOMES', 'WORKFLOW'].map(name => 'plugin/docs/' + name + '.md'),
  ...['bug', 'ci', 'commit', 'follow-up', 'task', 'test'].map(name => 'plugin/skills/' + name + '/SKILL.md'),
  ...['bug-investigator', 'code-reviewer', 'docs-updater', 'implementer', 'plan-critic', 'planner', 'test-writer']
    .map(name => 'plugin/agents/' + name + '.md'),
];

// Bound the input before npm applies package.json's files list. In particular,
// nested templates, provenance and docs never bring along local configuration.
function clientSource(name) {
  return ['package.json', 'README.md', 'AGENTS.md', 'CLAUDE.md', 'bin/kordrun.mjs',
    'tools/workflow/config-defaults.v1.json', 'tools/cli/permission-profile.v1.json',
    '.github/workflows/workflow-tools.yml', 'provenance/dayflow-extraction.json',
    'templates/dayflow/.claude/settings.json', 'plugin/.claude-plugin/plugin.json', 'plugin/hooks/hooks.json',
  ].includes(name) ||
    /^(?:tools\/(?:workflow|cli)|tests|scripts)\/[\w.-]+\.mjs$/.test(name) ||
    /^docs\/(?:[\w.-]+\.md|workflow-config\/(?:VALIDATION_CASES\.md|project-config\.v\d+\.schema\.json|examples\/[\w.-]+\.example\.json))$/.test(name) ||
    /^(?:plugin|templates\/dayflow\/\.claude)\/(?:README\.md|(?:agents|docs)\/[\w.-]+\.md|skills\/[\w-]+\/SKILL\.md)$/.test(name);
}

function safePath(name) {
  return isSafeName(name) && !name.split('/').some(part =>
    part.endsWith('.') || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
}

function snapshot() {
  const git = (args, input) => execFileSync('git', ['--no-replace-objects', ...args], { cwd: root, input, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  try { git(['diff', '--quiet', '--no-ext-diff']); }
  catch { throw new Error('Build from a Git checkout with all tracked changes staged or committed.'); }
  // Pin the blob ids in a single read. Never follow checkout links, run smudge
  // filters, copy untracked files, or consult a moving branch for the second half.
  const paths = [];
  for (const line of git(['ls-files', '--stage', '-z']).toString('utf8').split('\0')) {
    if (!line) continue;
    const [meta, name, extra] = line.split('\t');
    if (extra !== undefined) throw new Error('Unsupported path in Git index.');
    const [mode, oid, stage] = meta.split(' ');
    if (!clientSource(name) && !SERVER_FILES.includes(name)) continue;
    if (!/^100(?:644|755)$/.test(mode) || stage !== '0' || !safePath(name)) {
      throw new Error('Expected only regular, portable distribution sources.');
    }
    paths.push({ oid, name });
  }
  if (!paths.length) throw new Error('Empty source snapshot.');
  const blobs = git(['cat-file', '--batch'], paths.map(item => item.oid + '\n').join(''));
  let offset = 0;
  const files = new Map();
  for (const { oid, name } of paths) {
    const end = blobs.indexOf(10, offset);
    const [id, type, rawSize] = blobs.toString('ascii', offset, end).split(' ');
    const size = Number(rawSize);
    if (end < 0 || id !== oid || type !== 'blob' || !Number.isInteger(size) || size > MAX_FILE_BYTES) {
      throw new Error('Missing, oversized or invalid distribution source.');
    }
    offset = end + 1;
    const text = canonicalText(blobs.subarray(offset, offset + size));
    offset += size + 1;
    if (text === null) throw new Error('Distribution sources must be UTF-8 text.');
    files.set(name, text);
  }
  return files;
}

function readJson(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 16384) throw new Error('Invalid bundle metadata file.');
  const text = readFileSync(path, 'utf8');
  if (!parseJson(text).ok) throw new Error('Expected JSON without duplicate keys.');
  return JSON.parse(text);
}

function canonicalFiles(entries) {
  const files = new Map();
  const names = new Set();
  for (const [name, bytes] of entries) {
    const text = canonicalText(bytes);
    if (!safePath(name) || names.has(name.toLowerCase()) || text === null || !bytes.equals(Buffer.from(text))) {
      throw new Error('Expected unique portable paths and canonical UTF-8 text.');
    }
    files.set(name, text);
    names.add(name.toLowerCase());
  }
  return files;
}

// Reconstruct the entire manifest from the two actual archives. Archive hashes
// identify the local files, content hashes bind every file including generated
// plugin and release metadata regardless of tar order, timestamps or compression.
function inspect(dir, clientFile, serverFile, building = false) {
  const clientPath = join(dir, clientFile);
  const serverPath = join(dir, serverFile);
  const packed = checkTarball(clientPath, { strict: true });
  const service = readTarball(serverPath, { strict: true });
  const release = packed.manifest;
  const sources = canonicalFiles(packed.entries);
  const files = canonicalFiles(service.entries);
  const pkg = JSON.parse(sources.get('package.json'));
  if (!release.source_files.every(clientSource) || pkg.private !== true ||
      !requiredClient.every(name => sources.has(name)) ||
      // Previously issued bundles have no manager at all. New builds need the complete set.
      ((building || manager.some(name => sources.has(name))) && !manager.every(name => sources.has(name)))) {
    throw new Error('Client inventory is incomplete or unsafe.');
  }
  const client = {
    file: tarballName(release.version), size: packed.bytes.length, sha256: packed.sha256,
    content_hash: canonicalDigest(sources), version: release.version, release_hash: release.release_hash,
    plugin_version: release.plugin.version, plugin_source_hash: release.plugin.source_hash,
    collector_version: release.collector.version,
  };
  const hash = canonicalDigest(files);
  const server = {
    file: serverName(hash), size: service.bytes.length, sha256: service.sha256,
    content_hash: hash, version: checkServer(files),
  };
  const bundle_hash = canonicalDigest({ client: client.content_hash, server: server.content_hash });
  const manifest = { kind: 'kordrun-release-bundle', schema_version: 1, bundle_hash, client, server };
  return { manifest, packed, sidecar: releaseSummary(packed) };
}

export function authenticateBundle(path, expected, requireSidecar = false) {
  if (!HEX.test(expected)) throw new Error('Supply the trusted SHA-256 bundle identity with --expect.');
  const dir = dirname(path);
  if (!lstatSync(dir).isDirectory()) throw new Error('Bundle directory must not be a link.');
  const metadata = readJson(path);
  const { client, server } = metadata;
  if (metadata.bundle_hash !== expected ||
      ![client?.file, server?.file].every(name => safePath(name) && /^kordrun-[\w.+-]+\.tgz$/.test(name))) {
    throw new Error('Expected bundle identity or archive filenames do not match.');
  }
  const { manifest, packed, sidecar } = inspect(dir, client.file, server.file);
  if (!isDeepStrictEqual(metadata, manifest)) throw new Error('The manifest does not match the archives.');

  // A transferred pair needs just the manifest and archives. A local build
  // also retains and checks the legacy client sidecar.
  const legacy = join(dir, client.file + '.json');
  if ((requireSidecar || lstatSync(legacy, { throwIfNoEntry: false })) && !isDeepStrictEqual(readJson(legacy), sidecar)) {
    throw new Error('Client sidecar differs from the release.');
  }

  return { manifest, packed };
}

// Both bundle verification and client management use trusted local tools for this
// rebuild. The caller supplies an empty private folder and authenticated entries.
export function extractClient(dir, packed) {
  const sources = canonicalFiles(packed.entries);
  if (!parseJson(sources.get('package.json')).ok || !parseJson(sources.get('kordrun-release.json')).ok) {
    throw new Error('Invalid or ambiguous package metadata.');
  }
  writeFiles(dir, sources);
  verifyPackage(dir, { expectHash: packed.manifest.release_hash });
}

function verify(path, expected, requireSidecar = false) {
  const { manifest, packed } = authenticateBundle(path, expected, requireSidecar);
  // Only authenticated paths/bytes reach disk. Reuse the installed-package
  // checks, including a rebuild of the embedded plugin by trusted local tools.
  const temp = mkdtempSync(join(tmpdir(), 'kordrun-client-'));
  try {
    extractClient(temp, packed);
  } finally { clean(temp); }
  return manifest;
}

function build() {
  const files = snapshot();
  const server = new Map(SERVER_FILES.filter(name => files.has(name)).map(name => [name, files.get(name)]));
  checkServer(server);
  const dist = join(root, 'dist');
  mkdirSync(dist, { recursive: true });
  if (!lstatSync(dist).isDirectory()) throw new Error('dist must be a real directory.');
  const work = mkdtempSync(join(dist, '.building-'));
  try {
    writeFiles(work, [...files].filter(([name]) => clientSource(name)));
    const client = buildRelease(work);
    const output = join(work, 'dist');
    const filename = serverName(canonicalDigest(server));
    writeFileSync(join(output, filename), serverArchive(server), { flag: 'wx' });
    const { manifest } = inspect(output, client.file, filename, true);
    const staged = join(output, 'manifest.json');
    writeFileSync(staged, serializeManifest(manifest), { flag: 'wx' });
    verify(staged, manifest.bundle_hash, true);
    const folder = 'bundle-' + manifest.bundle_hash;
    const destination = join(dist, folder);
    const path = 'dist/' + folder + '/manifest.json';
    if (lstatSync(destination, { throwIfNoEntry: false })) {
      return { manifest: path, ...verify(join(destination, 'manifest.json'), manifest.bundle_hash, true) };
    }
    renameWithRetry(output, destination);
    return { manifest: path, ...manifest };
  } finally { clean(work); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    let result;
    if (args.length === 1 && args[0] === 'build') result = build();
    else if (args.length === 4 && args[0] === 'verify' && args[2] === '--expect') {
      result = { manifest: args[1], ...verify(resolve(args[1]), args[3]) };
    } else throw new Error('Use build or verify <manifest> --expect <bundle_hash>.');
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    process.stderr.write('kordrun-release-bundle: ' + error.message + '\n');
    process.exitCode = 1;
  }
}
