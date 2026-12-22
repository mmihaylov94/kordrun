// tools/cli/tar.mjs: the minimal read-only tarball reader and checkTarball (R2 D1, AC-03 library parts).
// Hand-made archives cover the parser and its refusals; one real release tarball (scripts/release-pack.mjs) covers checkTarball.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { tempDir } from './config-fixtures.mjs';
import {
  buildRelease, buildTar, importProduct, packageTarball, paxData, rewriteTarball, sha256, tarballEntries, writeTemp,
} from './kordrun-fixtures.mjs';

const { readTarball, checkTarball } = await importProduct('tools/cli/tar.mjs');

const refused = (reason, run) => assert.throws(run, error => {
  assert.equal(error.reason, reason, error.message);
  assert.equal(error.component, 'release', 'tarball refusals belong to the release component');
  assert.equal(typeof error.message, 'string');
  assert.ok(error.message.length > 0);
  return true;
});

function archive(t, name, bytes) {
  const dir = tempDir(t, 'kordrun-tar-');
  return { dir, file: writeTemp(dir, name, bytes) };
}

test('regular files and folders below package/ are read as names relative to package/, with their exact bytes', t => {
  const binary = Buffer.from(Array.from({ length: 256 }, (_, index) => index));
  const { file } = archive(t, 'a.tgz', packageTarball({ 'package.json': '{"name":"x"}\n', 'bin/tool.mjs': 'console.log(1);\n', 'data.bin': binary, 'empty.txt': '' }));
  const { entries } = readTarball(file);
  assert.deepEqual([...entries.keys()].sort(), ['bin/tool.mjs', 'data.bin', 'empty.txt', 'package.json']);
  assert.equal(entries.get('package.json').toString('utf8'), '{"name":"x"}\n');
  assert.deepEqual(entries.get('data.bin'), binary);
  assert.equal(entries.get('empty.txt').length, 0);
  assert.ok(Buffer.isBuffer(entries.get('bin/tool.mjs')));
});

test('bundle mode refuses alternate tar interpretations without changing legacy reads', t => {
  const entry = { name: 'package/bin/tool.mjs', data: 'ok' };
  const tar = buildTar([entry]);
  const { file } = archive(t, 'valid.tgz', gzipSync(tar));
  assert.equal(readTarball(file, { strict: true }).entries.get('bin/tool.mjs').toString(), 'ok');
  const padded = Buffer.from(tar);
  padded[520] = 1;
  for (const alternate of [
    buildTar([{ ...entry, name: entry.name + '/' }]),
    buildTar([{ ...entry, mode: 0o4755 }]),
    buildTar([{ name: 'global', type: 'g', data: paxData({ path: '../outside' }) }, entry]),
    buildTar([{ name: 'package/extra/', type: '5' }, entry]),
    padded, tar.subarray(0, -512), Buffer.concat([tar, tar]),
  ]) {
    const { file } = archive(t, 'alternate.tgz', gzipSync(alternate));
    assert.equal(readTarball(file).entries.size, 1);
    refused('tarball-invalid', () => readTarball(file, { strict: true }));
  }
});

test('the sha256 of the file is returned and an expected sha256 is enforced (case-insensitive)', t => {
  const { file } = archive(t, 'b.tgz', packageTarball({ 'package.json': '{}\n' }));
  const digest = sha256(readFileSync(file));
  assert.equal(readTarball(file).sha256, digest);
  assert.equal(readTarball(file, { expectSha256: digest }).sha256, digest);
  assert.equal(readTarball(file, { expectSha256: digest.toUpperCase() }).sha256, digest);
  refused('tarball-sha256-mismatch', () => readTarball(file, { expectSha256: '0'.repeat(64) }));
  const wrong = digest.slice(0, 63) + (digest.endsWith('0') ? '1' : '0');
  refused('tarball-sha256-mismatch', () => readTarball(file, { expectSha256: wrong }));
});

test('reading never writes next to the archive and never changes it', t => {
  const { dir, file } = archive(t, 'c.tgz', packageTarball({ 'package.json': '{}\n', 'sub/dir/file.txt': 'x\n' }));
  const before = [readdirSync(dir), sha256(readFileSync(file))];
  readTarball(file);
  assert.deepEqual([readdirSync(dir), sha256(readFileSync(file))], before);
});

test('names in the ustar prefix field, in pax path records and in GNU long-name entries are all understood; pax global headers are skipped', t => {
  const longName = 'package/' + 'deep/'.repeat(30) + 'file-with-a-long-name.txt';
  assert.ok(longName.length > 100);
  const entries = [
    { name: 'package/', type: '5' },
    { name: 'pax-global', type: 'g', data: paxData({ comment: 'global header' }) },
    { name: 'ignored-by-pax', type: 'x', data: paxData({ path: longName }) },
    { name: 'truncated-name', data: 'pax body\n' },
    { name: '././@LongLink', type: 'L', data: Buffer.concat([Buffer.from('package/gnu/' + 'g'.repeat(120) + '.txt'), Buffer.from([0])]) },
    { name: 'truncated', data: 'gnu body\n' },
    { name: 'tail.txt', prefix: 'package/prefixed/dir', data: 'ustar prefix body\n' },
    { name: 'package/short.txt', data: 'short\n' },
  ];
  const { file } = archive(t, 'names.tgz', gzipSync(buildTar(entries)));
  const read = readTarball(file).entries;
  assert.equal(read.get(longName.slice('package/'.length)).toString(), 'pax body\n');
  assert.equal(read.get('gnu/' + 'g'.repeat(120) + '.txt').toString(), 'gnu body\n');
  assert.equal(read.get('prefixed/dir/tail.txt').toString(), 'ustar prefix body\n');
  assert.equal(read.get('short.txt').toString(), 'short\n');
  assert.equal(read.size, 4, 'global headers and folders add no entries');
});

test('an entry outside package/, an absolute or parent-relative path and a duplicate name are tarball-invalid', t => {
  const cases = {
    'outside package/': [{ name: 'other/file.txt', data: 'x' }],
    'package-like prefix': [{ name: 'package-evil/file.txt', data: 'x' }],
    'no folder component': [{ name: 'file.txt', data: 'x' }],
    'absolute path': [{ name: '/etc/passwd', data: 'x' }],
    'drive path': [{ name: 'C:/Windows/x', data: 'x' }],
    'parent traversal': [{ name: 'package/../escape.txt', data: 'x' }],
    'embedded parent': [{ name: 'package/a/../../escape.txt', data: 'x' }],
    'duplicate name': [{ name: 'package/a.txt', data: '1' }, { name: 'package/a.txt', data: '2' }],
    'duplicate through ./': [{ name: 'package/a.txt', data: '1' }, { name: 'package/sub/../a.txt', data: '2' }],
    'pax absolute': [{ name: 'p', type: 'x', data: paxData({ path: '/abs/file.txt' }) }, { name: 'q', data: 'x' }],
    'pax traversal': [{ name: 'p', type: 'x', data: paxData({ path: 'package/../../x' }) }, { name: 'q', data: 'x' }],
  };
  for (const [label, entries] of Object.entries(cases)) {
    const { file } = archive(t, 'bad.tgz', gzipSync(buildTar(entries)));
    refused('tarball-invalid', () => readTarball(file));
    assert.ok(label);
  }
});

test('anything but a regular file or a folder is tarball-invalid: links, devices, FIFOs', t => {
  for (const type of ['1', '2', '3', '4', '6']) {
    const { file } = archive(t, 'special.tgz', gzipSync(buildTar([{ name: 'package/special', type, linkname: 'package/target' }])));
    refused('tarball-invalid', () => readTarball(file));
  }
});

test('damaged archives are tarball-invalid: bad checksum, truncated data, truncated gzip, not gzip, plain tar', t => {
  const good = buildTar([{ name: 'package/a.txt', data: 'a'.repeat(1000) }]);
  const bad = {
    'a wrong header checksum': gzipSync(buildTar([{ name: 'package/a.txt', data: 'x', badChecksum: true }])),
    'a size larger than the data': gzipSync(buildTar([{ name: 'package/a.txt', data: 'x', size: 100000 }], { trailer: false })),
    'a garbage size field': gzipSync(Buffer.concat([Buffer.from(good)]).fill(0x7a, 124, 130)),
    'truncated gzip': gzipSync(good).subarray(0, 40),
    'text that is not gzip': Buffer.from('this is not an archive at all'),
    'an uncompressed tar': good,
    'an empty file': Buffer.alloc(0),
  };
  for (const [label, bytes] of Object.entries(bad)) {
    const { file } = archive(t, 'damaged.tgz', bytes);
    assert.throws(() => readTarball(file), error => { assert.equal(error.reason, 'tarball-invalid', label + ': ' + error.message); return true; }, label);
  }
});

test('a file over 64 MiB is refused before anything is read (tarball-too-large)', t => {
  const { file } = archive(t, 'big.tgz', Buffer.alloc(0));
  truncateSync(file, 64 * 1024 * 1024 + 1);
  refused('tarball-too-large', () => readTarball(file));
  refused('tarball-too-large', () => readTarball(file, { expectSha256: '0'.repeat(64) }));
});

test('an archive that unpacks to more than 256 MiB is refused (decompression bomb)', t => {
  const bomb = gzipSync(Buffer.alloc(257 * 1024 * 1024), { level: 1 });
  assert.ok(bomb.length < 64 * 1024 * 1024, 'the fixture itself is a small file');
  const { file } = archive(t, 'bomb.tgz', bomb);
  assert.throws(() => readTarball(file), error => {
    assert.ok(['tarball-too-large', 'tarball-invalid'].includes(error.reason), 'unexpected reason ' + error.reason);
    assert.equal(error.component, 'release');
    return true;
  });
});

// --------------------------------------------------------------------------------------------------
// checkTarball against a real release tarball
// --------------------------------------------------------------------------------------------------
const MANIFEST = 'kordrun-release.json';
const edited = async (t, label, edit) => {
  const dir = tempDir(t, 'kordrun-tar-');
  return rewriteTarball(await tarballEntries('base'), join(dir, label + '.tgz'), edit);
};
const manifestOf = entries => JSON.parse(entries.get(MANIFEST).toString('utf8'));

test('checkTarball accepts the release tarball and returns its sha256 and manifest; an expected sha256 is enforced', () => {
  const build = buildRelease('base');
  const checked = checkTarball(build.tgz);
  assert.equal(checked.sha256, sha256(readFileSync(build.tgz)));
  assert.equal(checked.sha256, build.tarball_sha256);
  assert.equal(checked.manifest.kind, 'kordrun-release');
  assert.equal(checked.manifest.version, build.version);
  assert.equal(checked.manifest.release_hash, build.release_hash);
  assert.equal(checkTarball(build.tgz, { expectSha256: build.tarball_sha256 }).manifest.release_hash, build.release_hash);
  refused('tarball-sha256-mismatch', () => checkTarball(build.tgz, { expectSha256: '1'.repeat(64) }));
});

test('checkTarball refuses a tarball without a manifest (release-manifest-missing) and an invalid manifest (release-manifest-invalid)', async t => {
  refused('release-manifest-missing', () => checkTarball(rewriteTarball(new Map(), join(tempDir(t, 'kordrun-tar-'), 'x.tgz'), () => new Map([['package.json', Buffer.from('{}\n')]]))));
  const dropped = await edited(t, 'dropped', map => { map.delete(MANIFEST); return map; });
  refused('release-manifest-missing', () => checkTarball(dropped));
  for (const [label, text] of Object.entries({
    garbage: 'not json at all',
    'an array': '[]',
    'wrong kind': JSON.stringify({ kind: 'something-else' }),
    empty: '{}',
  })) {
    const file = await edited(t, 'invalid', map => { map.set(MANIFEST, Buffer.from(text)); return map; });
    refused('release-manifest-invalid', () => checkTarball(file));
    assert.ok(label);
  }
});

test('checkTarball checks every listed file: content-changed, missing-files and unowned-files', async t => {
  const target = 'tools/workflow/audit-report.mjs';
  const changed = await edited(t, 'changed', map => { map.set(target, Buffer.concat([map.get(target), Buffer.from('// tampered\n')])); return map; });
  refused('content-changed', () => checkTarball(changed));
  const missing = await edited(t, 'missing', map => { map.delete(target); return map; });
  refused('missing-files', () => checkTarball(missing));
  const unowned = await edited(t, 'unowned', map => { map.set('tools/workflow/extra-unlisted.mjs', Buffer.from('export {};\n')); return map; });
  refused('unowned-files', () => checkTarball(unowned));
});

test('checkTarball recomputes release_hash from the sources: consistent per-file hashes with changed content give release-mismatch', async t => {
  const target = 'AGENTS.md';
  const file = await edited(t, 'mismatch', map => {
    const text = Buffer.from(map.get(target).toString('utf8') + '\nA consistent but different source line.\n');
    map.set(target, text);
    const manifest = manifestOf(map);
    manifest.files[target] = sha256(text);
    map.set(MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
    return map;
  });
  refused('release-mismatch', () => checkTarball(file));
});

test('checkTarball keeps the parser refusals: an entry outside package/ and a duplicate name are tarball-invalid', async t => {
  const entries = await tarballEntries('base');
  const files = {};
  for (const [name, bytes] of entries) files[name] = bytes;
  const dir = tempDir(t, 'kordrun-tar-');
  const outside = writeTemp(dir, 'outside.tgz', packageTarball(files, { extra: [{ name: 'evil/file.txt', data: 'x' }] }));
  refused('tarball-invalid', () => checkTarball(outside));
  const duplicate = writeTemp(dir, 'duplicate.tgz', packageTarball(files, { extra: [{ name: 'package/package.json', data: '{}' }] }));
  refused('tarball-invalid', () => checkTarball(duplicate));
});
