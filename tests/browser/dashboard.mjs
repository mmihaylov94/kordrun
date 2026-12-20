// Optional acceptance. Run with playwright-core and its matching Chromium available.
// Only the disposable PostgreSQL harness creates data. No ingestion process is started.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startDashboardFixture } from '../dashboard-fixture.mjs';
import { assertUsage } from '../claude-usage-fixture.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const output = process.argv[2] || 'dist/dashboard';
mkdirSync(output, { recursive: true });
const f = await startDashboardFixture();
assert.ok(!f.skip, f.skip);
let browser;
try {
  assert.equal(f.ctx.mode, 'cluster');
  // Include a check and a range of recorded states alongside missing data.
  const q = f.ctx.schema;
  await f.ctx.query(`WITH doc AS (
    INSERT INTO ${q}.documents (task_id, batch_id, path, kind)
    SELECT task_id, id, 'evidence/001-verification.json', 'verification'
    FROM ${q}.ingestion_batches WHERE task_id = $1 RETURNING id, batch_id
  ) INSERT INTO ${q}.document_revisions (document_id, batch_id, revision, content, size, sha256_raw)
    SELECT id, batch_id, 1, $2::bytea, octet_length($2::bytea), encode(sha256($2::bytea), 'hex') FROM doc`,
  [f.ids.kordrun, Buffer.from(JSON.stringify({ schema_version: 3, execution: {
    runner: 'kordrun-verify-run', commands: [{ command_id: 'workflow-checks', duration_ms: 12800,
      finished_at: '2026-01-01T00:00:15Z', exit_status: 0 }],
  } }))]);
  for (const [project, slug, outcome, second] of [
    ['kordrun', 'audit-index', 'completed', 9], ['dayflow', 'offline-sync', 'blocked', 8],
    ['gamma', 'project-setup', 'completed', 7], ['kordrun', 'cli-compatibility', 'completed', 6],
  ]) {
    await f.ctx.query(`WITH task AS (
      INSERT INTO ${q}.tasks(id, project_id, slug, workflow, tasks_root)
      SELECT gen_random_uuid(), id, $2, 'feature', 'docs/tasks/' FROM ${q}.projects WHERE key = $1
      RETURNING id
    ), batch AS (
      INSERT INTO ${q}.ingestion_batches(id,project_id,credential_id,machine_id,task_id,idempotency_key,request_sha256,item_count,result,received_at)
      SELECT gen_random_uuid(),project_id,credential_id,machine_id,task.id,encode(sha256(convert_to($2::text,'UTF8')),'hex'),request_sha256,1,'{}',$4
      FROM ${q}.ingestion_batches,task WHERE task_id = $5 RETURNING id,task_id
    ), doc AS (
      INSERT INTO ${q}.documents(task_id,batch_id,path,kind)
      SELECT task_id,id,'records.jsonl','records' FROM batch RETURNING id,batch_id
    ), revision AS (
      INSERT INTO ${q}.document_revisions(document_id,batch_id,revision,content,size,sha256_raw)
      SELECT id,batch_id,1,'',0,encode(sha256(''::bytea),'hex') FROM doc RETURNING id,batch_id
    ) INSERT INTO ${q}.records(task_id,batch_id,sequence,source_revision_id,event_type,event,recorded_at)
      SELECT task.id,batch_id,1,revision.id,'outcome',jsonb_build_object('outcome',$3::text),$4 FROM revision,task`,
    [project, slug, outcome, new Date(Date.UTC(2026,0,1,0,0,second)), f.ids[project]]);
  }
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1360, height: 900 },
    // The test CA has no system trust. Server identity is tested by the HTTPS integration suite.
    ignoreHTTPSErrors: true, clientCertificates: [{ origin: f.origin, ...f.client }],
  });
  const errors = [];
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const items = page.locator('.feed tbody tr');
  const screenshot = name => page.screenshot({ path: join(output, 'dashboard-' + name + '.png') });
  const refresh = async (path, status = 200) => {
    const [response] = await Promise.all([page.waitForResponse(r => r.url().includes('/api/' + path)), page.click('#refresh')]);
    assert.equal(response.status(), status);
    await page.waitForSelector('#refresh:enabled');
  };

  await page.goto(f.origin);
  await items.first().waitFor();
  assert.equal(await items.count(), 12);
  assert.match(await items.nth(0).innerText(), /Dayflow/);
  assert.match(await items.nth(1).innerText(), /Kordrun/);
  assert.match(await items.nth(2).innerText(), /stale/i);
  assert.match(await items.nth(2).innerText(), /failed/i);
  assert.match(await items.last().innerText(), /Unknown/);
  await page.mouse.click(15, 120);
  await screenshot('activity');
  await page.getByText('Next', { exact: false }).first().click();
  await page.getByText('Page 2', { exact: false }).first().waitFor();
  const addTask = slug => f.ctx.query(`INSERT INTO ${q}.tasks(id, project_id, slug, workflow, tasks_root)
    SELECT gen_random_uuid(), id, $1, 'feature', 'docs/tasks/' FROM ${q}.projects WHERE key = 'gamma'`, [slug]);
  await addTask('late-manual');
  await refresh('activity');
  assert.equal(await items.count(), 7);
  assert.equal(await page.locator('.count').innerText(), '19');
  // Evict the old snapshot to ensure the timer really requests fresh data on page two.
  await page.evaluate(async () => {
    for (let i = 0; i < 8; i++) {
      const r = await fetch('/api/activity');
      if (!r.ok) throw new Error('Unable to allocate snapshot');
    }
  });
  await addTask('late-auto');
  await page.clock.install();
  await page.selectOption('#interval', '30');
  const update = page.waitForResponse(r => r.url().includes('/api/activity'));
  await page.clock.fastForward(31000);
  assert.equal((await update).status(), 200);
  await page.waitForSelector('#refresh:enabled');
  await page.selectOption('#interval', '0');
  assert.equal(await items.count(), 8);
  assert.equal(await page.locator('.count').innerText(), '20');
  await page.getByRole('button', { name: /Previous/ }).click();
  await page.locator('.task').first().waitFor();
  await page.locator('#projects button', { hasText: 'Dayflow' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.task').length === 2);
  await page.locator('#projects button', { hasText: 'Kordrun' }).click();
  await page.locator('.task[href*="project=kordrun"]').first().waitFor();
  await page.fill('#pr', '18');
  await page.click('#apply');
  await page.waitForSelector('#refresh:enabled');
  await page.waitForFunction(() => document.querySelectorAll('.task').length === 1);
  await page.click('.task');
  await page.waitForSelector('#download');
  const deepLink = page.url();
  assert.ok(deepLink.includes(f.ids.kordrun));
  await page.click('#revisions summary');
  await page.locator('#revisions button', { hasText: /001.md .*r1/ }).click();
  await page.locator('pre').filter({ hasText: '[redacted]' }).waitFor();
  assert.equal(await page.locator('pre').innerText(), '<b>synthetic kordrun</b> [redacted]');
  assert.equal(await page.locator('pre b').count(), 0);
  await screenshot('evidence');
  await page.click('#close');
  await page.locator('#revisions button', { hasText: /001.md .*r2/ }).click();
  await page.locator('pre').filter({ hasText: 'corrected kordrun' }).waitFor();
  await page.click('#close');
  await refresh('report');
  assert.equal(page.url(), deepLink);
  await page.click('#revisions summary');
  await page.getByText('workflow-checks').first().waitFor();
  await screenshot('task');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const json = readFileSync(await download.path(), 'utf8');
  assert.equal(JSON.parse(json).task.audit_id, f.ids.kordrun);
  assert.doesNotMatch(json, /private-|codex-usage|<b>/);
  await download.delete();
  await page.click('#back');
  await page.waitForSelector('.task[href*="project=kordrun"]');
  assert.equal(await page.inputValue('#pr'), '18');
  assert.equal(await items.count(), 1);
  await page.click('#reset');
  await page.waitForFunction(() => document.querySelectorAll('.task').length === 12);
  await page.setViewportSize({ width: 390, height: 700 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('.task').nth(7).click();
  await page.waitForSelector('#download');
  await page.click('#back');
  await items.first().waitFor();
  assert.ok(await page.evaluate(() => scrollY > 0));
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.locator('.task[href*="' + f.ids.gamma + '"]').click();
  const panel = page.locator('#claude-usage');
  const cells = () => panel.locator('tbody tr').evaluateAll(rows =>
    rows.map(row => [...row.cells].map(cell => cell.textContent.trim())));
  const captureUsage = size => panel.screenshot({ path: join(output, 'dashboard-usage-' + size + '.png') });
  await panel.waitFor();
  assert.match(await panel.innerText(), /100 tokens/);
  assert.match(await panel.innerText(), /5 of 6 requests attributed/);
  assert.match(await panel.innerText(), /2 of 3 worker requests/);
  assert.deepEqual((await cells()).map(row => row.slice(0, 4)), [
    ['Workers', '65', '65%', '3'], ['Coordinator', '20', '20%', '1'],
    ['Unattributed', '10', '10%', '1'], ['Compaction', '5', '5%', '1'],
  ]);
  assert.deepEqual((await cells())[0].slice(4), ['6,500 ms', '31', '18', '11', '5']);
  await captureUsage('desktop');
  await page.click('#sort-known_tokens');
  assert.equal(await panel.locator('[aria-sort]').getAttribute('aria-sort'), 'ascending');
  assert.equal((await cells())[0][0], 'Compaction');
  await page.click('#sort-known_tokens');
  for (const [dimension, largest, tokens] of [
    ['by_role', 'Planner', '40'], ['by_model', 'claude-sonnet-4-6', '50'], ['by_effort', 'Low', '50'],
  ]) {
    await page.selectOption('#claude-dimension', dimension);
    const rows = await cells();
    assert.deepEqual(rows[0].slice(0, 3), [largest, tokens, tokens + '%']);
    assert.equal(rows.reduce((sum, row) => sum + Number(row[1]), 0), 100);
    assert.equal(rows.reduce((sum, row) => sum + parseFloat(row[2]), 0), 100);
    if (dimension === 'by_role') assert.ok(rows.some(row => /unknown role/i.test(row[0]) && row[1] === '10'));
  }
  const [usageDownload] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const usageJson = readFileSync(await usageDownload.path(), 'utf8');
  assertUsage(JSON.parse(usageJson).claude);
  assert.doesNotMatch(usageJson, /private-/);
  await usageDownload.delete();
  await page.setViewportSize({ width: 390, height: 700 });
  await page.selectOption('#claude-dimension', 'by_scope');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal((await cells())[0][2], '65%');
  await captureUsage('mobile');
  await page.selectOption('#claude-sort', 'requests');
  await page.click('#claude-order');
  assert.equal((await cells()).at(-1)[0], 'Workers');
  await page.click('#back');
  await items.first().waitFor();

  const tab = await context.newPage();
  await tab.goto(deepLink);
  await tab.waitForSelector('#download');
  await tab.close();
  await page.bringToFront();
  await page.selectOption('#interval', '30');
  const scheduled = page.waitForResponse(r => r.url().includes('/api/activity'));
  await page.clock.fastForward(31000);
  assert.equal((await scheduled).status(), 200);
  await page.selectOption('#interval', '0');
  await page.waitForSelector('#refresh:enabled');
  const original = readFileSync(f.pinFile);
  writeFileSync(f.pinFile, '');
  await refresh('activity', 403);
  assert.equal(await items.count(), 0);
  writeFileSync(f.pinFile, original);
  await refresh('activity');
  await f.ctx.query('REVOKE USAGE ON SCHEMA ' + f.ctx.schema + ' FROM dashboard_reader');
  await refresh('activity', 503);
  await page.getByText('Freshness unknown').waitFor();
  assert.equal(await items.count(), 0);
  assert.deepEqual(errors, []);
  console.log('Chromium passed: offline ingestion, project and PR filters, paging, missing/stale/failed data, revision safety, report download, deep link, mobile restoration, refresh, revocation and database refusal.');
} finally {
  await browser?.close();
  await f.close();
}
