#!/usr/bin/env node
// Content evidence only: neither unchanged files nor a manifest proves that checks passed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value, fields) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
const DEFAULT_EXCLUDE = 'docs/tasks';
const relativePath = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 &&
  !value.includes('\0') && !value.startsWith('/') &&
  !/^[A-Za-z]:/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..');
// The excluded audit directory (default docs/tasks; tasks.root in configured repositories) is never hashed.
function exclusion(exclude) {
  const value = exclude ?? DEFAULT_EXCLUDE;
  if (!relativePath(value) || value.includes('\\') || value.length > 1024) throw new Error('Unsafe fingerprint exclusion.');
  return value + '/';
}
export const safePath = (value, exclude) => relativePath(value) && !value.startsWith(exclusion(exclude));

// Preserve the original file and native link encodings. A link-file is a Git
// symlink materialized as a regular file, so hash its exact bytes under a third tag.
function hashFiles(files) {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file.path + '\0');
    if (file.type === 'link') hash.update('link\0' + file.target + '\0');
    else {
      hash.update(file.type + '\0' + file.mode + '\0');
      hash.update(Buffer.from(file.sha256, 'hex'));
    }
  }
  return hash.digest('hex');
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// Keep untracked names separate: a valid name can itself look like a stage
// record. Only the first tab separates the header from the literal path.
function checkoutEntries(git, prefix) {
  const entries = new Map();
  for (const row of utf8.decode(git('ls-files', '--stage', '-v', '-z')).split('\0')) {
    if (!row) continue;
    const tab = row.indexOf('\t');
    const header = /^(\S) ([0-7]{6}) (?:[0-9a-f]{40}|[0-9a-f]{64}) ([0-3])$/.exec(row.slice(0, tab));
    if (tab < 0 || !header) throw new Error('Unsupported Git index entry.');
    const name = row.slice(tab + 1);
    if (name.startsWith(prefix)) continue;
    const [, tag, mode, stage] = header;
    if (tag !== 'H' || stage !== '0' || entries.has(name)) {
      throw new Error('Review and verification require a full checkout without skip-worktree, assume-unchanged or unmerged entries.');
    }
    if (!['100644', '100755', '120000'].includes(mode)) throw new Error('Unsupported tracked path (Git mode ' + mode + '): ' + name);
    entries.set(name, mode);
  }
  for (const entry of utf8.decode(git('ls-files', '--others', '--exclude-standard', '-z')).split('\0')) {
    if (!entry || entry.startsWith(prefix)) continue;
    const name = process.platform === 'win32' ? entry.replace(/\/$/, '') : entry;
    if (entries.has(name)) throw new Error('Ambiguous Git checkout entry: ' + name);
    entries.set(name, null);
  }
  return entries;
}

export function checkoutSnapshot(cwd = process.cwd(), { exclude } = {}) {
  const prefix = exclusion(exclude);
  const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  const root = git('rev-parse', '--show-toplevel').toString().trim();
  cwd = root;
  const entries = checkoutEntries(git, prefix);
  const files = [], executable = [], directories = new Set(), junctions = new Set();
  const linkEntry = name => ({ path: name, type: 'link', target: utf8.decode(readlinkSync(join(root, name), { encoding: 'buffer' })) });
  paths:
  for (const name of [...entries.keys()].sort()) {
    if (!safePath(name, exclude) || (process.platform === 'win32' && name.includes('\\'))) throw new Error('Unsupported repository path.');
    const path = join(root, name);
    let stat;
    try {
      // lstat on a leaf alone would follow a replaced parent directory.
      let parent = '';
      for (const component of name.split('/').slice(0, -1)) {
        parent = parent ? parent + '/' + component : component;
        if (directories.has(parent)) continue;
        const dir = lstatSync(join(root, parent));
        // Git for Windows can enumerate untracked junction descendants. Record
        // the link once, without following it or hiding any tracked descendant.
        if (dir.isSymbolicLink() && entries.get(name) === null) {
          if (!entries.has(parent)) junctions.add(parent);
          continue paths;
        }
        if (!dir.isDirectory()) throw new Error('Unsupported linked or non-directory parent of ' + name);
        directories.add(parent);
      }
      stat = lstatSync(path);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      continue;
    }
    const mode = entries.get(name);
    if (stat.isSymbolicLink()) {
      if (mode && mode !== '120000') throw new Error('Tracked file is now a symbolic link. Stage the type change first: ' + name);
      files.push(linkEntry(name));
    } else if (stat.isFile()) {
      if (mode === '100755' || (mode === null && (stat.mode & 0o100))) executable.push(name);
      files.push({ path: name, type: mode === '120000' ? 'link-file' : 'file', mode: stat.mode & 0o111, sha256: sha256(readFileSync(path)) });
    } else throw new Error('Unsupported tracked path (for example a submodule): ' + name);
  }
  if (junctions.size) {
    for (const name of junctions) files.push(linkEntry(name));
    files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  }
  return { manifest: { schema_version: 1, fingerprint: hashFiles(files), files }, executable };
}

export function manifest(cwd, opts) { return checkoutSnapshot(cwd, opts).manifest; }

export function fingerprint(cwd = process.cwd(), opts = {}) { return manifest(cwd, opts).fingerprint; }

// Older snapshots could encode a 120000 placeholder as an ordinary file.
// Only an attested delivery commit can disambiguate that historical encoding.
export function historicalLinkIssue(root, head, manifest) {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)) throw new Error('Invalid historical delivery commit.');
  let tree;
  try {
    tree = utf8.decode(execFileSync('git', ['--no-replace-objects', 'ls-tree', '-rz', head + '^{commit}'], {
      cwd: root, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    }));
  } catch {
    return 'Cannot inspect historical delivery commit ' + head + ' locally.';
  }
  const files = new Set(manifest.files.filter(file => file.type === 'file').map(file => file.path));
  for (const row of tree.split('\0')) {
    if (row.startsWith('120000 ') && files.has(row.slice(row.indexOf('\t') + 1))) {
      return 'Historical delivery ' + head + ' tracked a symbolic link where the manifest records an ordinary file.';
    }
  }
  return null;
}

// Manifests are comparable only under the same exclusion; paths inside it make a manifest invalid.
export function validateManifest(value, { exclude } = {}) {
  exclusion(exclude);
  if (!exact(value, ['schema_version', 'fingerprint', 'files']) || value.schema_version !== 1 ||
      !digest(value.fingerprint) || !Array.isArray(value.files) || value.files.length > 100000) {
    throw new Error('Invalid content manifest.');
  }
  let previous = null;
  for (const file of value.files) {
    if (!safePath(file?.path, exclude) || (previous !== null && file.path <= previous)) throw new Error('Invalid manifest path/order.');
    previous = file.path;
    if (file.type === 'file' || file.type === 'link-file') {
      if (!exact(file, ['path', 'type', 'mode', 'sha256']) || !Number.isInteger(file.mode) || file.mode < 0 || file.mode > 0o111 ||
          (file.mode & ~0o111) !== 0 || !digest(file.sha256)) throw new Error('Invalid manifest file.');
    } else if (file.type === 'link') {
      if (!exact(file, ['path', 'type', 'target']) || typeof file.target !== 'string' ||
          file.target.length > 65536 || file.target.includes('\0')) throw new Error('Invalid manifest link.');
    } else throw new Error('Invalid manifest path type.');
  }
  if (hashFiles(value.files) !== value.fingerprint) throw new Error('Manifest fingerprint does not match its content.');
  return value;
}

export function compareManifests(before, after, { exclude } = {}) {
  validateManifest(before, { exclude }); validateManifest(after, { exclude });
  const left = new Map(before.files.map(file => [file.path, file]));
  const right = new Map(after.files.map(file => [file.path, file]));
  const added = [], removed = [], changed = [];
  for (const [path, file] of right) {
    const prior = left.get(path);
    if (!prior) added.push(path);
    else if (file.type !== prior.type || file.mode !== prior.mode || file.sha256 !== prior.sha256 || file.target !== prior.target) changed.push(path);
  }
  for (const path of left.keys()) if (!right.has(path)) removed.push(path);
  return { before_fingerprint: before.fingerprint, after_fingerprint: after.fingerprint,
    unchanged: before.fingerprint === after.fingerprint, added, removed, changed };
}

export function main(argv = process.argv.slice(2), cwd = process.cwd(), { exclude } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    manifest: { type: 'boolean' }, compare: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node tools/workflow/fingerprint.mjs [--manifest | --compare <saved-manifest.json>]');
    console.log('Compare: exit 0 unchanged, 1 changed, 2 invalid. Output is evidence, never automatic test approval.');
    return 0;
  }
  if (positionals.length || (values.manifest && values.compare)) throw new Error('Choose a fingerprint, --manifest or --compare.');
  if (values.compare) {
    const path = resolve(cwd, values.compare), stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) throw new Error('Manifest must be a bounded regular file.');
    const before = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    const result = compareManifests(before, manifest(cwd, { exclude }), { exclude });
    console.log(JSON.stringify(result, null, 2));
    return result.unchanged ? 0 : 1;
  }
  const current = manifest(cwd, { exclude });
  console.log(values.manifest ? JSON.stringify(current, null, 2) : current.fingerprint);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { process.exitCode = main(); } catch (error) {
    console.error(error.message);
    process.exitCode = process.argv.length > 2 ? 2 : 1;
  }
}
