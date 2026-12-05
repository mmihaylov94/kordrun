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

// Keep this byte sequence identical to the original fingerprint implementation.
function hashFiles(files) {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file.path + '\0');
    if (file.type === 'link') hash.update('link\0' + file.target + '\0');
    else {
      hash.update('file\0' + file.mode + '\0');
      hash.update(Buffer.from(file.sha256, 'hex'));
    }
  }
  return hash.digest('hex');
}

export function manifest(cwd = process.cwd(), { exclude } = {}) {
  const prefix = exclusion(exclude);
  const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  const root = git('rev-parse', '--show-toplevel').toString().trim();
  cwd = root;
  const names = new Set(git('ls-files', '-z', '--cached', '--others', '--exclude-standard')
    .toString().split('\0').filter(Boolean));
  const files = [];
  for (const name of [...names].sort()) {
    // Audit documents change as checks are recorded; no executable code belongs here.
    if (name.startsWith(prefix)) continue;
    const path = join(root, name);
    let stat;
    try { stat = lstatSync(path); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      continue;
    }
    if (!safePath(name, exclude)) throw new Error('Unsupported repository path.');
    if (stat.isSymbolicLink()) files.push({ path: name, type: 'link', target: readlinkSync(path) });
    else if (stat.isFile()) files.push({ path: name, type: 'file', mode: stat.mode & 0o111, sha256: sha256(readFileSync(path)) });
    else throw new Error('Unsupported tracked path (for example a submodule): ' + name);
  }
  return { schema_version: 1, fingerprint: hashFiles(files), files };
}

export function fingerprint(cwd = process.cwd(), opts = {}) { return manifest(cwd, opts).fingerprint; }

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
    if (file.type === 'file') {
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
