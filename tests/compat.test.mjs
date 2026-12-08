// tools/cli/compat.mjs: COMPAT and the pure checkCompatibility (R2 section 2, AC-05 library part).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from './config-fixtures.mjs';
import { deepFreeze, importProduct } from './kordrun-fixtures.mjs';

const { COMPAT, checkCompatibility } = await importProduct('tools/cli/compat.mjs');

const REASONS = ['node-unsupported', 'management-schema-unsupported', 'incompatible-audit-layout', 'audit-store-unresolved', 'collector-install-schema-unsupported'];
const candidate = () => structuredClone(COMPAT);
const ok = { candidate: undefined, state: null, store: { layout_version: null, error_code: null }, collectorInstall: null, nodeVersion: 'v22.0.0' };
const check = (overrides = {}) => checkCompatibility({ ...ok, candidate: candidate(), ...overrides });
const reasons = result => result.refusals.map(item => item.reason).sort();

test('COMPAT declares the settled matrix (R2 section 2)', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(COMPAT)), {
    management_schema: 1, plugin_artifact_schema: 2, collector_install_schema: 1, collector_protocol: 1,
    collector_service: 'kordrun-agent-audit', audit_layouts: [1], node_min: 22,
  });
});

test('COMPAT agrees with the code it describes: plugin schema, collector service, audit layout, install schema, engines', async () => {
  const plugin = await importProduct('scripts/plugin-package.mjs');
  const temp = mkdtempSync(join(tmpdir(), 'kordrun-compat-'));
  try {
    const built = plugin.buildPlugin({ output: join(temp, 'artifact') });
    const record = JSON.parse(readFileSync(join(built.destination, 'kordrun-install.json'), 'utf8'));
    assert.equal(record.schema_version, COMPAT.plugin_artifact_schema);
  } finally { rmSync(temp, { recursive: true, force: true }); }
  assert.equal((await importProduct('tools/workflow/agent-audit.mjs')).SERVICE, COMPAT.collector_service);
  assert.deepEqual([(await importProduct('tools/workflow/audit-store.mjs')).LAYOUT_VERSION], [...COMPAT.audit_layouts]);
  const engines = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).engines.node;
  assert.equal(engines, '>=' + COMPAT.node_min);
});

test('a release that matches the current world is compatible with no refusals', () => {
  assert.deepEqual(check(), { ok: true, refusals: [] });
  const withEverything = check({ state: { management_schema: 1 }, store: { layout_version: 1, error_code: null }, collectorInstall: { schema: 1 }, nodeVersion: 'v26.1.0' });
  assert.deepEqual(withEverything, { ok: true, refusals: [] });
});

test('Node below 22 is refused as node-unsupported; 22 and newer pass', () => {
  for (const version of ['v20.11.1', 'v21.7.3', 'v18.0.0', 'v0.12.18']) {
    const result = check({ nodeVersion: version });
    assert.equal(result.ok, false, version);
    assert.deepEqual(reasons(result), ['node-unsupported'], version);
  }
  for (const version of ['v22.0.0', 'v22.12.0', 'v24.1.0', 'v26.13.1']) assert.equal(check({ nodeVersion: version }).ok, true, version);
  assert.equal(check({ nodeVersion: process.version }).ok, process.versions.node.split('.')[0] >= 22);
});

test('a state or a release with an unsupported management_schema is refused', () => {
  for (const schema of [2, 0, 99]) {
    const result = check({ state: { management_schema: schema } });
    assert.equal(result.ok, false, 'state ' + schema);
    assert.deepEqual(reasons(result), ['management-schema-unsupported'], 'state ' + schema);
  }
  const future = check({ candidate: { ...candidate(), management_schema: 2 } });
  assert.equal(future.ok, false);
  assert.ok(reasons(future).includes('management-schema-unsupported'));
  assert.equal(check({ state: { management_schema: 1 } }).ok, true);
});

test('audit layouts: a store layout the release does not list is refused; an unresolved store is refused', () => {
  const layout2 = check({ store: { layout_version: 2, error_code: null } });
  assert.equal(layout2.ok, false);
  assert.deepEqual(reasons(layout2), ['incompatible-audit-layout']);
  // The T4 release declares only layout 2 (a store at layout 1 is no longer supported by it).
  const t4 = check({ candidate: { ...candidate(), audit_layouts: [2] }, store: { layout_version: 1, error_code: null } });
  assert.deepEqual(reasons(t4), ['incompatible-audit-layout']);
  assert.equal(check({ candidate: { ...candidate(), audit_layouts: [1, 2] }, store: { layout_version: 2, error_code: null } }).ok, true);
  assert.equal(check({ store: { layout_version: null, error_code: null } }).ok, true, 'no store yet is compatible');
  for (const code of ['ERR_KORDRUN_STORE_CONFLICT', 'ERR_KORDRUN_STORE_SPLIT', 'ERR_KORDRUN_MACHINE_INVALID']) {
    const result = check({ store: { layout_version: null, error_code: code } });
    assert.equal(result.ok, false, code);
    assert.deepEqual(reasons(result), ['audit-store-unresolved'], code);
  }
});

test('an existing collector install.json with an unsupported schema is refused', () => {
  const result = check({ collectorInstall: { schema: 2 } });
  assert.equal(result.ok, false);
  assert.deepEqual(reasons(result), ['collector-install-schema-unsupported']);
  assert.equal(check({ collectorInstall: { schema: 1 } }).ok, true);
  assert.equal(check({ collectorInstall: null }).ok, true);
});

test('every refusal is {component, reason, message} with a stable reason, the compat component and a plain sentence', () => {
  const result = check({ state: { management_schema: 3 }, store: { layout_version: 7, error_code: null }, collectorInstall: { schema: 9 }, nodeVersion: 'v20.0.0' });
  assert.equal(result.ok, false);
  assert.deepEqual(reasons(result), ['collector-install-schema-unsupported', 'incompatible-audit-layout', 'management-schema-unsupported', 'node-unsupported']);
  for (const refusal of result.refusals) {
    assert.deepEqual(Object.keys(refusal).sort(), ['component', 'message', 'reason']);
    assert.equal(refusal.component, 'compat');
    assert.ok(REASONS.includes(refusal.reason), refusal.reason);
    assert.equal(typeof refusal.message, 'string');
    assert.ok(refusal.message.length > 10 && !/undefined|\[object/.test(refusal.message), refusal.message);
    assert.ok(!/[A-Za-z]:\\|\/home\/|\/Users\//.test(refusal.message), 'no absolute path in a message');
  }
});

test('the check is pure: inputs are not changed (frozen inputs work) and results repeat', () => {
  const input = deepFreeze({ candidate: candidate(), state: { management_schema: 2 }, store: { layout_version: 3, error_code: null }, collectorInstall: { schema: 5 }, nodeVersion: 'v18.0.0' });
  const first = checkCompatibility(input);
  const second = checkCompatibility(input);
  assert.deepEqual(first, second);
  assert.equal(first.ok, false);
  assert.notEqual(first, second, 'a fresh result per call');
});

test('malformed input is refused rather than accepted: a missing candidate or a non-version Node string', () => {
  const noCandidate = checkCompatibility({ state: null, store: null, collectorInstall: null, nodeVersion: 'v22.0.0' });
  assert.equal(noCandidate.ok, false);
  const garbage = check({ nodeVersion: 'not-a-version' });
  assert.equal(garbage.ok, false);
  assert.ok(reasons(garbage).includes('node-unsupported'));
});
