#!/usr/bin/env node
// Step 8 live evidence post-processor (coordinator-owned, not packaged).
//
// The driver's classifier (run-permissions-live.mjs) recognised an `ask` only from the message Claude prints when an
// ask RULE matches ("haven't granted it yet"). When no rule matches at all (the baseline before apply and the check
// after remove), Claude's default prompt in `claude -p` is refused with "This command requires approval" (or the
// "multiple operations ... require approval" and PowerShell "require manual approval" forms for compound lines). The PermissionRequest hook fires in both cases,
// which is the signal that Claude would have prompted. This script re-reads results.json and adds `got_v2`:
//   ask (rule)    = hook entry + "haven't granted it yet"            (unchanged driver rule)
//   ask (default) = hook entry + "require(s) [manual] approval"           (added rule, no matching permission rule)
//   deny          = no hook entry + "has been denied"                (unchanged)
// It never changes `got`; both values are kept. It writes a redacted copy (home folder, user name and run root
// replaced) and prints a summary.
//
// Usage: node reclassify.mjs <results.json> <out-redacted.json> [--redact <text>]...
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { redact: { type: 'string', multiple: true } } });
const [input, output] = positionals;
if (!input || !output) { console.error('usage: reclassify.mjs <results.json> <out-redacted.json> [--redact <text>]...'); process.exit(2); }
const results = JSON.parse(readFileSync(input, 'utf8'));

for (const c of results.cases) {
  const d = c.detail ?? {};
  let v2 = c.got;
  if (c.got === 'inconclusive' && d.reason === 'denial without the expected hook/message pairing' && d.hook === true && /requires? (manual )?approval/.test(d.message ?? '')) v2 = 'ask';
  c.got_v2 = v2;
  c.ask_kind = v2 === 'ask' ? (c.got === 'ask' ? 'rule' : 'default') : null;
  c.pass_v2 = v2 === c.expect;
}
results.summary_v2 = {
  classifier: 'v2: ask also = hook entry + "require(s) [manual] approval" (no matching rule); see reclassify.mjs header',
  cases: results.cases.length,
  passed: results.cases.filter(c => c.pass_v2).length,
  failed: results.cases.filter(c => !c.pass_v2).map(c => c.phase + '/' + c.session + '/' + c.id),
};
results.isolation.unchanged = ['real_settings_json_sha256', 'real_claude_json_sha256', 'real_skills_kordrun']
  .every(k => results.isolation.before?.[k] === results.isolation.after?.[k]);

let text = JSON.stringify(results, null, 2);
const redactions = (values.redact ?? []).filter(Boolean).sort((a, b) => b.length - a.length);
for (const r of redactions) {
  for (const variant of new Set([r, r.replaceAll('\\', '/'), r.replaceAll('\\', '\\\\'), r.replaceAll('/', '\\\\')])) text = text.split(variant).join('<redacted>');
}
writeFileSync(output, text + '\n');
console.log(JSON.stringify({ summary: results.summary, summary_v2: results.summary_v2, isolation_unchanged: results.isolation.unchanged,
  new_real_project_folders: results.isolation.new_real_project_folders }, null, 2));
