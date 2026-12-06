// F001 reproduction for finding 3: render through the source renderer and run the line through real Git Bash.
import { renderCommand } from '../../tools/workflow/command-render.mjs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { realpathSync } from 'node:fs';
const gitExec = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
const bash = join(gitExec, '..', '..', '..', 'bin', 'bash.exe');
const root = realpathSync(process.cwd());
const args = ['/probe-leading-slash', '--opt=/x/y', '/a:/b', '//double', '-I/inc', 'C:/kept', 'key=/v', 'plain'];
const line = renderCommand({ argv: ['node', '.kordrun/f001/argv-probe.mjs', ...args], cwd: '.', repositoryRoot: root, platform: 'windows', shell: 'posix' });
const out = execFileSync(bash, ['-c', line], { encoding: 'utf8' }).trim();
const got = JSON.parse(out);
console.log('rendered (cwd redacted):', line.split(root.split(String.fromCharCode(92)).join('/')).join('<root>'));
for (let i = 0; i < args.length; i++) console.log((got[i] === args[i] ? 'same     ' : 'CHANGED  ') + JSON.stringify(args[i]) + ' -> ' + JSON.stringify(got[i]));
