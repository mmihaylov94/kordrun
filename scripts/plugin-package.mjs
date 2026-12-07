#!/usr/bin/env node
// Build a normalized, content-addressed plugin; installation is always an explicit command.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, mkdirSync, writeFileSync, renameSync, realpathSync } from 'node:fs';
import { resolve, join, relative, dirname, isAbsolute, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const runtimeFiles = ['start-task.mjs', 'task-record.mjs', 'fingerprint.mjs', 'agent-audit.mjs', 'audit-report.mjs', 'audit-store.mjs', 'plugin-runtime.mjs',
  'config-loader.mjs', 'config-schema.mjs', 'config-json.mjs', 'project-context.mjs', 'command-render.mjs', 'verification.mjs', 'delivery.mjs', 'ci-readiness.mjs',
  'dispatch-profile.mjs', 'machine-local.mjs', 'ci-inventory.mjs'];
// Loader assets, read through the loader's relative URLs; the artifact keeps the source layout.
const assetFiles = ['tools/workflow/config-defaults.v1.json', 'docs/workflow-config/project-config.v1.schema.json'];
const hash = data => createHash('sha256').update(data).digest('hex');
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function walk(root, prefix = '') {
  const files = [];
  for (const name of readdirSync(join(root, prefix)).sort()) {
    const path = prefix ? prefix + '/' + name : name;
    const stat = lstatSync(join(root, path));
    if (stat.isSymbolicLink()) throw new Error('Plugin sources cannot be symlinks.');
    if (stat.isDirectory()) files.push(...walk(root, path));
    else if (stat.isFile()) files.push(path);
    else throw new Error('Unsupported plugin file.');
  }
  return files;
}
function regularText(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) throw new Error('Invalid plugin source.');
  return utf8.decode(readFileSync(file)).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}
function ensureDirectory(path) {
  const absolute = resolve(path);
  const parent = dirname(absolute);
  if (parent !== absolute) ensureDirectory(parent);
  if (existsSync(absolute)) {
    if (lstatSync(absolute).isSymbolicLink() || !lstatSync(absolute).isDirectory()) throw new Error('Installation directories must not be links.');
  } else mkdirSync(absolute);
}
export function buildPlugin({ root = sourceRoot, output = join(root, 'dist', 'claude-plugin') } = {}) {
  const contents = new Map();
  for (const name of walk(join(root, 'plugin'))) {
    if (!/^(?:\.claude-plugin\/plugin\.json|README\.md|(?:agents|skills|hooks|docs)\/[a-zA-Z0-9_./-]+\.(?:md|json))$/.test(name)) throw new Error('Unlisted plugin content: ' + name);
    contents.set(name, regularText(join(root, 'plugin', name)));
  }
  const add = (name, text) => {
    if (contents.has(name)) throw new Error('Plugin artifact path collision: ' + name);
    contents.set(name, text);
  };
  for (const name of runtimeFiles) add('tools/workflow/' + name, regularText(join(root, 'tools/workflow', name)));
  for (const name of assetFiles) add(name, regularText(join(root, name)));
  // Version metadata only: the loader reads `version` for its shared:<version> label. Every module is .mjs.
  const sourcePackage = JSON.parse(regularText(join(root, 'package.json')));
  if (typeof sourcePackage.version !== 'string') throw new Error('Source package.json has no version.');
  add('package.json', JSON.stringify({ name: 'kordrun', version: sourcePackage.version, private: true }, null, 2) + '\n');
  const digest = hash([...contents].sort(([a],[b]) => a.localeCompare(b, 'en')).map(([name, text]) => name + '\0' + text + '\0').join(''));
  const manifest = JSON.parse(contents.get('.claude-plugin/plugin.json'));
  manifest.version += '.' + digest.slice(0, 12);
  contents.set('.claude-plugin/plugin.json', JSON.stringify(manifest, null, 2) + '\n');
  const files = Object.fromEntries([...contents].map(([name, text]) => [name, hash(text)]));
  contents.set('kordrun-install.json', JSON.stringify({ owner: 'kordrun', schema_version: 1, source_hash: digest, version: manifest.version, files }, null, 2) + '\n');
  const destination = join(resolve(output), digest);
  if (existsSync(destination)) {
    verifyPlugin(destination);
    if (JSON.parse(readFileSync(join(destination, 'kordrun-install.json'))).source_hash !== digest) throw new Error('Artifact identity mismatch.');
    return { destination, version: manifest.version, digest };
  }
  ensureDirectory(output);
  const staging = join(resolve(output), '.staging-' + randomUUID());
  mkdirSync(staging);
  for (const [name,text] of contents) { mkdirSync(dirname(join(staging,name)), { recursive: true }); writeFileSync(join(staging,name),text,{flag:'wx'}); }
  renameSync(staging,destination);
  return { destination, version: manifest.version, digest };
}
export function verifyPlugin(folder) {
  if (lstatSync(folder).isSymbolicLink()) throw new Error('Plugin directory cannot be a link.');
  const meta = JSON.parse(regularText(join(folder, 'kordrun-install.json')));
  if (meta.owner !== 'kordrun' || meta.schema_version !== 1 || !/^[a-f0-9]{64}$/.test(meta.source_hash) || !meta.files || typeof meta.files !== 'object') throw new Error('Not a managed Kordrun artifact.');
  const actual = walk(folder).filter(name => name !== 'kordrun-install.json').sort();
  if (JSON.stringify(actual) !== JSON.stringify(Object.keys(meta.files).sort())) throw new Error('Plugin has missing or unowned files; nothing overwritten.');
  for (const name of actual) if (hash(readFileSync(join(folder,name))) !== meta.files[name]) throw new Error('Plugin content changed: ' + name);
  return meta;
}
export function installPlugin(artifact, configHome) {
  const meta = verifyPlugin(artifact);
  const home = resolve(configHome), target = join(home, 'skills', 'kordrun');
  // Fixed target under the explicitly selected Claude configuration directory; no recursive removal.
  const rel = relative(home, target);
  if (rel !== join('skills','kordrun') || isAbsolute(rel) || rel.startsWith('..' + sep)) throw new Error('Unsafe installation target.');
  ensureDirectory(home);
  ensureDirectory(join(home, 'skills'));
  if (existsSync(target)) {
    const previous = verifyPlugin(target);
    if (previous.source_hash === meta.source_hash) return { target, version: meta.version, unchanged: true };
    throw new Error('A different Kordrun version is installed. Preserve it; reviewed upgrade support is a later task.');
  }
  const staging = join(home, '.kordrun-install-' + randomUUID());
  mkdirSync(staging);
  for (const name of walk(artifact)) { mkdirSync(dirname(join(staging,name)), {recursive:true}); writeFileSync(join(staging,name),readFileSync(join(artifact,name)),{flag:'wx'}); }
  verifyPlugin(staging);
  renameSync(staging, target);
  return { target: realpathSync(target), version: meta.version, unchanged: false };
}
export function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({args:argv,allowPositionals:true,options:{'config-home':{type:'string'}}});
  if (positionals.length !== 1 || !['build','install'].includes(positionals[0])) throw new Error('Use plugin-package.mjs build|install [--config-home <absolute Claude directory>].');
  const artifact = buildPlugin();
  if (positionals[0] === 'build') { console.log(JSON.stringify(artifact)); return; }
  const configured = values['config-home'] ?? process.env.CLAUDE_CONFIG_DIR;
  if (configured !== undefined && !isAbsolute(configured)) throw new Error('Claude configuration directory must be absolute.');
  console.log(JSON.stringify(installPlugin(artifact.destination, configured ?? join(homedir(), '.claude'))));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch(error) { console.error(error.message); process.exitCode = 1; }
}
