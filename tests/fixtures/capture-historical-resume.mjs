// Creates the fixture task of tests/historical-resume.test.mjs with the runtime of commit 1a044c8 (the last release before the
// step 5 closeout), in a temporary repository. Usage (from the repository root, with commit 1a044c8 available locally):
//   node tests/fixtures/capture-historical-resume.mjs <output-directory>
// It extracts `git archive 1a044c8` into a temporary directory, runs that runtime's `start historical --prompt-file ...` in the
// deterministic configured project (tests/step5-fixtures.mjs deterministicConfiguredProject), and copies the resulting task
// folder to <output-directory>/<task id>. Nothing else is written outside temporary directories.
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { REPO } from '../config-fixtures.mjs';
import { deterministicConfiguredProject } from '../step5-fixtures.mjs';

const output = process.argv[2];
if (!output) { console.error('Usage: capture-historical-resume.mjs <output-directory>'); process.exit(2); }
const scratch = mkdtempSync(join(tmpdir(), 'kordrun-historical-'));
const archive = join(scratch, 'runtime.tar');
const old = join(scratch, 'old');
mkdirSync(old);
for (const [command, args, cwd] of [['git', ['archive', '--format=tar', '-o', archive, '1a044c8'], REPO], ['tar', ['-xf', 'runtime.tar', '-C', 'old'], scratch]]) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) { console.error(command, args.join(' '), result.stderr); process.exit(1); }
}
const cleanups = [];
const p = deterministicConfiguredProject({ after: fn => cleanups.push(fn) });
const prompt = join(p.dir, 'historical-prompt.md');
writeFileSync(prompt, 'Build a small feature.\n');
const runtime = join(old, 'tools', 'workflow', 'plugin-runtime.mjs');
const started = JSON.parse(p.ok(['start', 'historical', '--prompt-file', prompt], { runtime }).stdout);
const target = join(resolve(output), started.taskPath.split('/').at(-1));
mkdirSync(resolve(output), { recursive: true });
cpSync(join(p.root, ...started.taskPath.split('/')), target, { recursive: true });
console.log(JSON.stringify({ task: started.taskPath, branch: started.branch, base_commit: p.git('rev-parse', 'upstream/trunk'), written: target }, null, 2));
for (const fn of cleanups.reverse()) { try { await fn(); } catch { /* temporary directories only */ } }
