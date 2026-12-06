// AT-08 real-shell probes for the rendered command lines (plan section 9 and revision 3 R3.8).
// Only harmless fixture programs run: probe.mjs prints its argument count and every argument as ASCII JSON, writes a marker
// file into its working directory and exits with the status chosen through PROBE_EXIT. A probe.cmd wrapper stands in for
// ./gradlew.bat (C-15 analog; Gradle is never run). Shells: Windows PowerShell 5.1 (powershell.exe), PowerShell 7 (pwsh),
// Git Bash (found from the Git installation, never the WSL launcher on PATH) and Linux bash. A shell that is missing is a
// local skip labelled "not run" and a failure under GITHUB_ACTIONS (R3.8, M5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync, chmodSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { renderCommand } from '../tools/workflow/command-render.mjs';
import { tempDir } from './config-fixtures.mjs';

const HOST = process.platform === 'win32' ? 'windows' : process.platform === 'linux' ? 'linux' : null;
const HOSTED = Boolean(process.env.GITHUB_ACTIONS);
const IS_WINDOWS = HOST === 'windows';

// ---------------------------------------------------------------------------------------------------------------
// Shell discovery

const works = (exe, args) => {
  const result = spawnSync(exe, args, { encoding: 'utf8', timeout: 30000, windowsHide: true });
  return !result.error && result.status === 0;
};

/** Git Bash from the Git installation (git --exec-path is <git>/mingw64/libexec/git-core), never `bash` from PATH. */
function locateGitBash() {
  const result = spawnSync('git', ['--exec-path'], { encoding: 'utf8', timeout: 30000 });
  if (result.error || result.status !== 0) return null;
  let current = result.stdout.trim();
  for (let depth = 0; depth < 6 && current; depth += 1) {
    for (const candidate of ['bin/bash.exe', 'usr/bin/bash.exe']) {
      const file = join(current, ...candidate.split('/'));
      if (existsSync(file) && works(file, ['-c', 'exit 0'])) return file;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

const SHELLS = [
  {
    id: 'powershell.exe', title: 'Windows PowerShell 5.1', shell: 'powershell', hosts: ['windows'],
    locate: () => (works('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0']) ? 'powershell.exe' : null),
    args: line => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', line]
  },
  {
    id: 'pwsh', title: 'PowerShell 7', shell: 'powershell', hosts: ['windows', 'linux'],
    locate: () => (works('pwsh', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0']) ? 'pwsh' : null),
    args: line => ['-NoProfile', '-NonInteractive', ...(IS_WINDOWS ? ['-ExecutionPolicy', 'Bypass'] : []), '-Command', line]
  },
  { id: 'git-bash', title: 'Git Bash', shell: 'posix', hosts: ['windows'], locate: locateGitBash, args: line => ['-c', line] },
  { id: 'bash', title: 'Linux bash', shell: 'posix', hosts: ['linux'], locate: () => (works('bash', ['-c', 'exit 0']) ? 'bash' : null), args: line => ['-c', line] }
].filter(spec => HOST && spec.hosts.includes(HOST));

const located = new Map();
function exeFor(spec) {
  if (!located.has(spec.id)) located.set(spec.id, spec.locate());
  return located.get(spec.id);
}

/** The executable for `spec`, or null after labelling the test skipped (local) or failing it (hosted). */
function needShell(t, spec) {
  const exe = exeFor(spec);
  if (exe) return exe;
  if (HOSTED) assert.fail(`${spec.title} (${spec.id}) is expected on hosted ${HOST} runners but is unavailable`);
  t.skip(`not run: ${spec.title} (${spec.id}) unavailable`);
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Harmless fixtures

const PROBE_SOURCE = `import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (process.env.PROBE_MARKER) writeFileSync(process.env.PROBE_MARKER, 'ran\\n');
const ascii = text => text.replace(/[\\u0080-\\uffff]/g, character => '\\\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
console.log(ascii(JSON.stringify({ argc: args.length, args, cwd: process.cwd() })));
process.exit(Number(process.env.PROBE_EXIT ?? 0));
`;

const nodePath = spec => (spec.shell === 'posix' && IS_WINDOWS ? process.execPath.replaceAll('\\', '/') : process.execPath);

function fixture(t, spec) {
  const root = realpathSync.native(tempDir(t, 'kordrun-probe-'));
  const put = (rel, text, mode) => {
    const file = join(root, ...rel.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    if (mode) chmodSync(file, mode);
    return file;
  };
  put('probe.mjs', PROBE_SOURCE);
  const api = {
    root, spec, exe: null, put,
    /** A directory below the root that also holds its own probe.mjs. */
    dir(rel) { put(rel + '/probe.mjs', PROBE_SOURCE); return rel; },
    line({ argv, cwd = '.' }) {
      return renderCommand({ argv, cwd, repositoryRoot: root, platform: HOST, shell: spec.shell });
    },
    run(line, { env = {}, cwd = root } = {}) {
      const result = spawnSync(api.exe, spec.args(line), {
        cwd, encoding: 'utf8', timeout: 90000, windowsHide: true, env: { ...process.env, PROBE_MARKER: 'probe-marker.txt', ...env }
      });
      assert.equal(result.error, undefined, String(result.error));
      let probe = null;
      const last = result.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
      if (last?.startsWith('{')) { try { probe = JSON.parse(last); } catch { probe = null; } }
      return { status: result.status, stdout: result.stdout, stderr: result.stderr, probe, out: result.stdout + '\n' + result.stderr };
    },
    node: argv => [nodePath(spec), 'probe.mjs', ...argv]
  };
  return api;
}

const norm = path => realpathSync.native(path).replaceAll('\\', '/').toLowerCase();

for (const spec of SHELLS) {
  const label = `AT-08 [${spec.id}]`;
  const prepare = t => {
    const exe = needShell(t, spec);
    if (!exe) return null;
    const f = fixture(t, spec);
    f.exe = exe;
    return f;
  };

  test(`${label} C-07 and C-07b: every argument arrives as one literal argument (no glob, variable or operator handling)`, t => {
    const f = prepare(t);
    if (!f) return;
    const args = ['app.dayflow.task.* extra', '$HOME', '$(x)', '`x`', '$env:X', ';', '&&', '-lead', "x'; echo hi; '", "it's", 'a  b', '*', '?', '[ab]', '%PATH%', '|'];
    const result = f.run(f.line({ argv: f.node(args) }));
    assert.equal(result.status, 0, result.out);
    assert.equal(result.probe?.argc, args.length, result.out);
    assert.deepEqual(result.probe.args, args);
    assert.equal(existsSync(join(f.root, 'probe-marker.txt')), true, 'the probe ran in the rendered directory');
  });

  test(`${label} C-13: a working directory with ', space, [, ], $ and non-ASCII characters is reached literally`, t => {
    const f = prepare(t);
    if (!f) return;
    const special = "sp ec'[x]$h \u00e9";
    f.dir(special);
    const result = f.run(f.line({ argv: f.node(['one']), cwd: special }));
    assert.equal(result.status, 0, result.out);
    assert.deepEqual(result.probe.args, ['one']);
    assert.equal(norm(result.probe.cwd.replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))), norm(join(f.root, special)));
    assert.equal(existsSync(join(f.root, special, 'probe-marker.txt')), true, 'the marker is in the special directory');
    assert.equal(existsSync(join(f.root, 'probe-marker.txt')), false, 'nothing ran in the previous directory');
  });

  test(`${label} C-15 analog: the command's own exit status 0 and 7 reaches the agent exactly`, t => {
    const f = prepare(t);
    if (!f) return;
    assert.equal(f.run(f.line({ argv: f.node(['ok']) }), { env: { PROBE_EXIT: '0' } }).status, 0);
    const seven = f.run(f.line({ argv: f.node(['bad']) }), { env: { PROBE_EXIT: '7' } });
    assert.equal(seven.status, 7, seven.out);
    assert.deepEqual(seven.probe.args, ['bad'], 'the program ran and printed before exiting');
  });

  test(`${label} C-17: a nonexistent cwd runs nothing in the previous directory and exits non-zero`, t => {
    const f = prepare(t);
    if (!f) return;
    const previous = join(f.root, 'previous');
    mkdirSync(previous);
    f.put('previous/probe.mjs', PROBE_SOURCE);
    const line = f.line({ argv: f.node(['never']), cwd: 'missing-dir' });
    if (spec.shell === 'powershell') assert.ok(line.includes('-ErrorAction Stop'), line);
    const result = f.run(line, { cwd: previous });
    assert.notEqual(result.status, 0, result.out);
    assert.equal(result.probe, null, 'the probe did not print: ' + result.out);
    assert.deepEqual(readdirSync(previous).filter(name => name !== 'probe.mjs'), [], 'no marker or other file appeared in the previous directory');
    assert.equal(existsSync(join(f.root, 'probe-marker.txt')), false);
    assert.equal(existsSync(join(f.root, 'missing-dir')), false);
  });

  test(`${label} a missing a0 runs nothing and exits non-zero (1 in PowerShell)`, t => {
    const f = prepare(t);
    if (!f) return;
    const result = f.run(f.line({ argv: ['kordrun-no-such-program-xyz', 'arg'] }));
    assert.notEqual(result.status, 0, result.out);
    if (spec.shell === 'powershell') assert.equal(result.status, 1, result.out);
    assert.equal(result.probe, null);
    assert.equal(existsSync(join(f.root, 'probe-marker.txt')), false);
  });

  test(`${label} F001/R-3 a leading-/ argument arrives exactly as given (no MSYS conversion accepted)`, t => {
    const f = prepare(t);
    if (!f) return;
    const result = f.run(f.line({ argv: f.node(['/probe-leading-slash']) }));
    assert.equal(result.status, 0, result.out);
    assert.equal(result.probe.argc, 1);
    assert.deepEqual(result.probe.args, ['/probe-leading-slash'], 'a converted value such as C:/Program Files/Git/probe-leading-slash is a failure');
  });

  test(`${label} F001/R-3 path-like values arrive literally: /probe-leading-slash, --opt=/x/y, /a:/b, //double, -I/inc, key=/v, x;/y, / and C:/kept`, t => {
    const f = prepare(t);
    if (!f) return;
    const args = ['/probe-leading-slash', '--opt=/x/y', '/a:/b', '//double', '-I/inc', 'key=/v', 'x;/y', '/', 'C:/kept'];
    const result = f.run(f.line({ argv: f.node(args) }));
    assert.equal(result.status, 0, result.out);
    assert.equal(result.probe?.argc, args.length, result.out);
    // Compared element by element so a failure names the value that was rewritten.
    args.forEach((value, index) => assert.equal(result.probe.args[index], value, `argument ${index} was rewritten`));
    assert.deepEqual(result.probe.args, args);
    assert.equal(existsSync(join(f.root, 'probe-marker.txt')), true, 'the probe ran in the rendered directory');
  });

  test(`${label} F001/R-3 the exit status and a missing program are unaffected by the path-conversion settings`, t => {
    const f = prepare(t);
    if (!f) return;
    const seven = f.run(f.line({ argv: f.node(['/x']) }), { env: { PROBE_EXIT: '7' } });
    assert.equal(seven.status, 7, seven.out);
    assert.deepEqual(seven.probe.args, ['/x']);
    const missing = f.run(f.line({ argv: ['kordrun-no-such-program-xyz', '/x'] }));
    assert.notEqual(missing.status, 0, missing.out);
    assert.equal(missing.probe, null);
  });

  if (spec.shell === 'powershell') {
    test(`${label} R3.3 .ps1 target: exit 5 gives 5, a normal end gives 0`, t => {
      const f = prepare(t);
      if (!f) return;
      f.put('exit5.ps1', 'exit 5\n');
      f.put('normal.ps1', "Write-Output 'ok'\n");
      assert.equal(f.run(f.line({ argv: ['./exit5.ps1'] })).status, 5);
      const normal = f.run(f.line({ argv: ['./normal.ps1'] }));
      assert.equal(normal.status, 0, normal.out);
    });

    test(`${label} R3.3 a cmdlet exits 0 when it succeeds and 1 when it fails`, t => {
      const f = prepare(t);
      if (!f) return;
      const ok = f.run(f.line({ argv: ['Get-Location'] }));
      assert.equal(ok.status, 0, ok.out);
      const bad = f.run(f.line({ argv: ['Get-Item', 'kordrun-missing-item-xyz'] }));
      assert.equal(bad.status, 1, bad.out);
    });

    test(`${label} R3.3 a stale LASTEXITCODE from an earlier native command cannot leak into the result`, t => {
      const f = prepare(t);
      if (!f) return;
      // The line resets $LASTEXITCODE itself, so a cmdlet after a failing native command still reports success.
      const prior = `& '${nodePath(spec)}' -e 'process.exit(9)'; `;
      const result = f.run(prior + f.line({ argv: ['Get-Location'] }));
      assert.equal(result.status, 0, result.out);
    });
  }

  if (IS_WINDOWS) {
    test(`${label} C-15 analog: a probe.cmd batch target (stand-in for ./gradlew.bat) keeps arguments and its exit status`, t => {
      const f = prepare(t);
      if (!f) return;
      f.put('probe.cmd', `@echo off\r\n"${process.execPath}" "%~dp0probe.mjs" %*\r\nexit /b %ERRORLEVEL%\r\n`);
      const ok = f.run(f.line({ argv: ['./probe.cmd', 'alpha', 'two words', ':task:check'] }));
      assert.equal(ok.status, 0, ok.out);
      assert.deepEqual(ok.probe.args, ['alpha', 'two words', ':task:check']);
      const seven = f.run(f.line({ argv: ['./probe.cmd', 'x'] }), { env: { PROBE_EXIT: '7' } });
      assert.equal(seven.status, 7, seven.out);
    });
  }

  if (IS_WINDOWS) {
    test(`${label} F001/R-3 m-4 a probe.cmd batch target receives path-like values exactly as given`, t => {
      const f = prepare(t);
      if (!f) return;
      f.put('probe.cmd', `@echo off
"${process.execPath}" "%~dp0probe.mjs" %*
exit /b %ERRORLEVEL%
`);
      const args = ['/probe-leading-slash', '--opt=/x/y', '/a:/b', '//double', '-I/inc', 'key=/v', 'x;/y', '/', 'C:/kept'];
      const result = f.run(f.line({ argv: ['./probe.cmd', ...args] }));
      assert.equal(result.status, 0, result.out);
      // What cmd.exe hands to node is asserted exactly: a value rewritten by MSYS (a drive path) or split by cmd.exe fails here.
      assert.equal(result.probe?.argc, args.length, result.out);
      args.forEach((value, index) => assert.equal(result.probe.args[index], value, `argument ${index} arrived as ${JSON.stringify(result.probe.args[index])}`));
    });
  }

  if (spec.shell === 'posix') {
    test(`${label} F001/R-3 m-4 the per-command MSYS variables are unset again in the same bash session after the command`, t => {
      const f = prepare(t);
      if (!f) return;
      const line = f.line({ argv: f.node(['/x', 'key=/v']) });
      const after = "printf 'AFTER:[%s][%s]\n' \"${MSYS_NO_PATHCONV-unset}\" \"${MSYS2_ARG_CONV_EXCL-unset}\" >&2";
      const result = f.run(`${line}; ${after}`, { env: { MSYS_NO_PATHCONV: undefined, MSYS2_ARG_CONV_EXCL: undefined } });
      assert.equal(result.status, 0, result.out);
      assert.deepEqual(result.probe.args, ['/x', 'key=/v'], 'the prefixed command received its values literally');
      assert.ok(result.stderr.includes('AFTER:[unset][unset]'), `the variables leaked into the session: ${result.stderr}`);
      assert.equal(process.env.MSYS_NO_PATHCONV, undefined, 'the test process itself was not changed');
    });
  }

  test(`${label} R3.8 an extensionless target resolves through the path (probe.cmd on Windows PowerShell, a shebang script elsewhere)`, t => {
    const f = prepare(t);
    if (!f) return;
    const bin = 'bin-extensionless';
    const batch = IS_WINDOWS && spec.shell === 'powershell';
    if (batch) f.put(bin + '/probe.cmd', `@echo off\r\n"${process.execPath}" "${join(f.root, 'probe.mjs')}" %*\r\nexit /b %ERRORLEVEL%\r\n`);
    else f.put(bin + '/probe', `#!/bin/sh\nexec "${nodePath(spec)}" "${join(f.root, 'probe.mjs').replaceAll('\\', '/')}" "$@"\n`, 0o755);
    const separator = IS_WINDOWS ? ';' : ':';
    const env = { PATH: join(f.root, bin) + separator + process.env.PATH };
    if (IS_WINDOWS) env.Path = env.PATH;
    const ok = f.run(f.line({ argv: ['probe', 'one'] }), { env });
    assert.equal(ok.status, 0, ok.out);
    assert.deepEqual(ok.probe.args, ['one']);
    const seven = f.run(f.line({ argv: ['probe', 'two'] }), { env: { ...env, PROBE_EXIT: '7' } });
    assert.equal(seven.status, 7, seven.out);
  });

  if (spec.id === 'git-bash') {
    test(`${label} C-06: the cwd is rendered as C:/... without backslashes and cd succeeds`, t => {
      const f = prepare(t);
      if (!f) return;
      f.dir('apps/mobile');
      const line = f.line({ argv: f.node(['go']), cwd: 'apps/mobile' });
      assert.match(line, /^cd -- '[A-Za-z]:\/[^\\]*apps\/mobile' && /);
      assert.ok(!line.includes('\\'), 'no backslash is rendered: ' + line);
      const result = f.run(line);
      assert.equal(result.status, 0, result.out);
      assert.equal(norm(result.probe.cwd), norm(join(f.root, 'apps/mobile')));
    });
  }
}

test('AT-08 the expected shells for this host are known (hosted runs require every one of them)', t => {
  if (!HOST) { t.skip('not run: probes support Windows and Linux hosts only'); return; }
  const missing = SHELLS.filter(spec => !exeFor(spec)).map(spec => spec.id);
  const expected = { windows: ['powershell.exe', 'pwsh', 'git-bash'], linux: ['bash', 'pwsh'] }[HOST];
  assert.deepEqual(SHELLS.map(spec => spec.id).sort(), [...expected].sort());
  if (HOSTED) assert.deepEqual(missing, [], 'hosted runners must provide every expected shell');
  else if (missing.length) t.skip(`not run: ${missing.join(', ')} unavailable locally`);
});
