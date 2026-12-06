// Feasibility: does a per-command MSYS_NO_PATHCONV/MSYS2_ARG_CONV_EXCL prefix keep argv literal, cwd and exit status?
import { renderCommand } from '../../tools/workflow/command-render.mjs';
import { spawnSync, execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { realpathSync, writeFileSync } from 'node:fs';
const bash = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'bin', 'bash.exe');
const root = realpathSync(process.cwd());
const args = ['/probe-leading-slash', '--opt=/x/y', '/a:/b', '//double', '-I/inc', 'C:/kept', 'key=/v', 'plain', 'x;/y', '/'];
const line = renderCommand({ argv: ['node', '.kordrun/f001/argv-probe.mjs', ...args], cwd: '.', repositoryRoot: root, platform: 'windows', shell: 'posix' });
const prefixed = line.replace(" && 'node'", " && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' 'node'");
const r = spawnSync(bash, ['-c', prefixed], { encoding: 'utf8' });
const got = JSON.parse(r.stdout.trim());
console.log('status', r.status, 'all literal:', JSON.stringify(got) === JSON.stringify(args));
for (let i = 0; i < args.length; i++) if (got[i] !== args[i]) console.log('CHANGED', JSON.stringify(args[i]), '->', JSON.stringify(got[i]));
writeFileSync('.kordrun/f001/exit7.mjs', 'process.exit(7)\n');
const e = spawnSync(bash, ['-c', line.split(" && 'node'")[0] + " && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' 'node' '.kordrun/f001/exit7.mjs' '/x'"], { encoding: 'utf8' });
console.log('exit status with prefix:', e.status);
const env = spawnSync(bash, ['-c', "echo \"after: [${MSYS_NO_PATHCONV-unset}]\""], { encoding: 'utf8' });
console.log('variable in the calling shell afterwards:', env.stdout.trim());
