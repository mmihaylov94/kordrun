// Minimal, read-only reader for npm release tarballs (gzip + ustar with pax/GNU long names). No dependencies.
// It never extracts to disk: entries are returned in memory, keyed by their name below `package/`.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fail } from './errors.mjs';
import {
  MANIFEST_NAME, PLUGIN_DIR, canonicalText, checkCollectorIdentity, computeSourceMapFromBuffers, isSafeName, parseManifest, releaseHash,
  releaseIdentity,
} from './release.mjs';

export const MAX_TARBALL_BYTES = 64 * 1024 * 1024;
export const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;
const BLOCK = 512;
const HEX64 = /^[a-f0-9]{64}$/;
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sha256 = data => createHash('sha256').update(data).digest('hex');
const invalid = detail => fail('tarball-invalid', 'The tarball is not a valid Kordrun package archive (' + detail + '). Nothing changed.');

function cString(buffer, start, length) {
  const field = buffer.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? field.length : end).toString('utf8');
}

function octal(buffer, start, length, what) {
  const field = buffer.subarray(start, start + length);
  if (field[0] & 0x80) invalid(what + ' uses base-256 encoding');
  const text = cString(buffer, start, length).replace(/[ \0]+$/, '').trim();
  if (text === '') return 0;
  if (!/^[0-7]{1,12}$/.test(text)) invalid(what + ' is not octal');
  return parseInt(text, 8);
}

function checksumOk(header) {
  const stored = octal(header, 148, 8, 'checksum');
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i];
  return sum === stored;
}

function parsePax(data) {
  const records = {};
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) invalid('a pax header record has no length');
    const lengthText = data.subarray(offset, space).toString('utf8');
    if (!/^[0-9]{1,8}$/.test(lengthText)) invalid('a pax header record length is not decimal');
    const length = Number(lengthText);
    if (length <= space - offset + 1 || offset + length > data.length || data[offset + length - 1] !== 0x0a) invalid('a pax header record is malformed');
    const record = data.subarray(space + 1, offset + length - 1).toString('utf8');
    const equals = record.indexOf('=');
    if (equals <= 0) invalid('a pax header record has no key');
    records[record.slice(0, equals)] = record.slice(equals + 1);
    offset += length;
  }
  return records;
}

function relativeName(raw) {
  if (raw.includes('\0') || raw.includes('\\')) invalid('an entry name contains NUL or a backslash');
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) invalid('an entry name is absolute');
  const trimmed = raw.endsWith('/') ? raw.slice(0, -1) : raw;
  const segments = trimmed.split('/');
  if (segments.some(segment => segment === '..')) invalid('an entry name contains ..');
  if (segments[0] !== 'package') invalid('an entry lies outside package/');
  const rest = segments.slice(1).join('/');
  if (rest !== '' && !isSafeName(rest)) invalid('an entry name has unexpected characters');
  return rest;
}

/**
 * readTarball(file, { expectSha256?, strict? }) -> { sha256, entries: Map<name below package/, Buffer> }
 * Refuses files over 64 MiB (tarball-too-large), a sha256 that differs from expectSha256 (tarball-sha256-mismatch),
 * and anything other than regular files and directories below package/ with unique, relative names (tarball-invalid).
 */
export function readTarball(file, { expectSha256, strict = false } = {}) {
  if (expectSha256 !== undefined && (typeof expectSha256 !== 'string' || !HEX64.test(expectSha256.toLowerCase()))) {
    fail('usage', 'The expected tarball sha256 must be 64 hexadecimal characters.');
  }
  let stat;
  try { stat = lstatSync(file); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') invalid('the file does not exist');
    throw error;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) invalid('not a regular file');
  if (stat.size > MAX_TARBALL_BYTES) fail('tarball-too-large', 'The tarball is larger than 64 MiB; a Kordrun release is much smaller. Nothing changed.');
  const bytes = readFileSync(file);
  const digest = sha256(bytes);
  if (expectSha256 !== undefined && digest !== expectSha256.toLowerCase()) {
    fail('tarball-sha256-mismatch', 'The tarball sha256 is ' + digest + ', not the expected ' + expectSha256.toLowerCase() + '. Nothing changed.');
  }
  let decoded;
  try { decoded = gunzipSync(bytes, { maxOutputLength: MAX_UNPACKED_BYTES, info: true }); } catch (error) {
    if (error?.code === 'ERR_BUFFER_TOO_LARGE' || error instanceof RangeError) fail('tarball-too-large', 'The tarball unpacks to more than 256 MiB. Nothing changed.');
    invalid('not gzip data');
  }
  if (strict && decoded.engine.bytesWritten !== bytes.length) invalid('trailing gzip data');
  const tar = decoded.buffer;
  const entries = new Map();
  let offset = 0, pending = null, ended = false;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every(byte => byte === 0)) { ended = true; break; }
    if (!checksumOk(header)) invalid('a header checksum is wrong');
    const type = String.fromCharCode(header[156]);
    const size = octal(header, 124, 12, 'an entry size');
    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) invalid('an entry is truncated');
    const data = tar.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;
    // The bundle has only short, regular ustar entries. Reject alternate interpretations
    // (extension records, folders, aliases, hidden padding) while keeping legacy reads intact.
    if (strict) {
      const mode = octal(header, 100, 8, 'mode');
      if (type !== '0' || header.toString('latin1', 257, 265) !== 'ustar\0' + '00' ||
          header.subarray(157, 257).some(Boolean) || header.subarray(345).some(Boolean) ||
          !/^[0-7]+[ \0]*$/.test(header.toString('latin1', 124, 136)) ||
          !/^[0-7]+[ \0]*$/.test(header.toString('latin1', 100, 108)) ||
          mode > 0o755 || (mode & 0o022) || !(mode & 0o400) ||
          !/^[A-Za-z0-9_.@+/-]+\0*$/.test(header.toString('latin1', 0, 100)) ||
          cString(header, 0, 100).endsWith('/') || tar.subarray(dataEnd, offset).some(Boolean)) {
        invalid('unsafe or ambiguous bundle entry');
      }
    }
    if (type === 'x') {
      if (pending) invalid('two extended headers precede one entry');
      const pax = parsePax(data);
      pending = { path: pax.path, size: pax.size };
      continue;
    }
    if (type === 'L') {
      if (pending) invalid('two extended headers precede one entry');
      pending = { path: cString(data, 0, data.length) };
      continue;
    }
    if (type === 'g') continue;
    const magic = cString(header, 257, 6);
    const prefix = magic === 'ustar' ? cString(header, 345, 155) : '';
    const shortName = cString(header, 0, 100);
    const raw = pending?.path ?? (prefix ? prefix + '/' + shortName : shortName);
    if (pending?.size !== undefined && Number(pending.size) !== size) invalid('a pax size differs from the header size');
    pending = null;
    if (type === '5') { relativeName(raw.endsWith('/') ? raw : raw + '/'); continue; }
    if (type !== '0' && type !== '\0') invalid('an entry is not a regular file or a folder');
    const name = relativeName(raw);
    if (name === '') invalid('a file entry has no name below package/');
    if (entries.has(name)) invalid('the entry ' + name + ' appears twice');
    entries.set(name, Buffer.from(data));
  }
  if (pending) invalid('an extended header has no entry');
  if (!ended) invalid('the archive has no end-of-archive marker');
  if (strict && (tar.length - offset !== 2 * BLOCK || tar.subarray(offset).some(Boolean))) invalid('invalid bundle end marker');
  // A strict caller can keep the exact authenticated archive, even if the transfer path changes.
  return strict ? { sha256: digest, entries, bytes } : { sha256: digest, entries };
}

/**
 * checkTarball(file, { expectSha256?, expectReleaseHash? }) -> { sha256, manifest }
 * readTarball, then: package/kordrun-release.json is valid; every listed file is present with the listed sha256 and
 * no file is unlisted; package.json carries the manifest version; the source map plus the {compat, collector_version}
 * identity entry recomputes to release_hash (release-mismatch); the collector version recomputed from the packed
 * COLLECTOR_APP_FILES equals collector.version (release-manifest-invalid); and, when given, `expectReleaseHash`
 * (alias `releaseHash`; 64 hex, any case) equals release_hash (release-mismatch; a malformed value is usage).
 */
export function checkTarball(file, { expectSha256, expectReleaseHash, releaseHash: releaseHashAlias, strict = false } = {}) {
  const expected = expectReleaseHash ?? releaseHashAlias;
  if (expected !== undefined && expected !== null && (typeof expected !== 'string' || !HEX64.test(expected.toLowerCase()))) {
    fail('usage', 'The expected release hash must be 64 hexadecimal characters.');
  }
  const { sha256: digest, entries, bytes } = readTarball(file, { expectSha256, strict });
  if (!entries.has(MANIFEST_NAME)) fail('release-manifest-missing', 'The tarball has no kordrun-release.json; it is not a Kordrun release (a pack:local archive has none). Nothing changed.');
  const text = canonicalText(entries.get(MANIFEST_NAME));
  if (text === null) fail('release-manifest-invalid', 'kordrun-release.json in the tarball is not UTF-8 text.');
  const manifest = parseManifest(text);
  const listed = Object.keys(manifest.files).sort(byCodePoint);
  const missing = listed.filter(name => !entries.has(name));
  if (missing.length) fail('missing-files', 'The tarball is missing files that kordrun-release.json lists: ' + missing.slice(0, 5).join(', ') + (missing.length > 5 ? ' (+' + (missing.length - 5) + ' more)' : '') + '.');
  const unowned = [...entries.keys()].filter(name => name !== MANIFEST_NAME && !Object.hasOwn(manifest.files, name)).sort(byCodePoint);
  if (unowned.length) fail('unowned-files', 'The tarball has files that kordrun-release.json does not list: ' + unowned.slice(0, 5).join(', ') + (unowned.length > 5 ? ' (+' + (unowned.length - 5) + ' more)' : '') + '.');
  const changed = listed.filter(name => sha256(entries.get(name)) !== manifest.files[name]);
  if (changed.length) fail('content-changed', 'The tarball has content that differs from kordrun-release.json: ' + changed.slice(0, 5).join(', ') + '.');
  let pkg;
  try { pkg = JSON.parse(entries.get('package.json').toString('utf8')); } catch { fail('release-manifest-invalid', 'package.json in the tarball is not valid JSON.'); }
  if (pkg?.name !== 'kordrun' || pkg?.version !== manifest.version) fail('release-manifest-invalid', 'package.json in the tarball names a different package or version than kordrun-release.json.');
  if (!listed.some(name => name.startsWith(PLUGIN_DIR + '/'))) fail('missing-files', 'The tarball has no prebuilt plugin.');
  const recomputed = releaseHash(computeSourceMapFromBuffers(entries, manifest.source_files, { baseVersion: manifest.base_version, identity: releaseIdentity(manifest) }));
  if (recomputed !== manifest.release_hash) {
    fail('release-mismatch', 'The tarball sources, compat and collector version hash to a different release_hash than kordrun-release.json states. Nothing changed.');
  }
  checkCollectorIdentity(manifest, name => (entries.has(name) ? entries.get(name) : null));
  if (expected !== undefined && expected !== null && expected.toLowerCase() !== manifest.release_hash) {
    fail('release-mismatch', 'The tarball is release ' + manifest.release_hash + ', not the expected ' + expected.toLowerCase() + '. Nothing changed.');
  }
  return strict ? { sha256: digest, manifest, entries, bytes } : { sha256: digest, manifest };
}
