// Captures the golden output of the unconfigured legacy launcher (tests/legacy-cli.test.mjs LC-01b).
// Usage (from the repository root, with commit 1a044c8 available locally):
//   git show 1a044c8:tools/workflow/start-task.mjs > <scratch>/start-task-1a044c8.mjs
//   node tests/fixtures/capture-legacy-cli-golden.mjs <scratch>/start-task-1a044c8.mjs tests/fixtures/legacy-cli/golden-1a044c8.json
// The scenario runs in a temporary repository; every machine value in the result is replaced by a placeholder.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { legacyCliScenario } from '../step5-fixtures.mjs';

const [runtime, output] = process.argv.slice(2);
if (!runtime || !output) { console.error('Usage: capture-legacy-cli-golden.mjs <start-task.mjs> <output.json>'); process.exit(2); }
const cleanups = [];
const observed = legacyCliScenario({ after: fn => cleanups.push(fn) }, resolve(runtime));
writeFileSync(resolve(output), JSON.stringify(observed, null, 2) + '\n');
for (const fn of cleanups.reverse()) { try { await fn(); } catch { /* temporary directories only */ } }
