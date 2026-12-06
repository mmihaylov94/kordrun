// AT-07 rendering golden tests for tools/workflow/command-render.mjs (plan section 6.1, plan revision 3 R3.3).
// The renderer is pure: every case injects the repository root and platform, so the Windows and POSIX forms are
// checked on every host. Nothing here runs a rendered line; tests/shell-probe.test.mjs does that with harmless fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SHELLS, quotePowerShell, quotePosix, nativeCwd, renderCommand } from '../tools/workflow/command-render.mjs';

// R3.3 (U-1 with M4): the amended PowerShell form. Everything after the argument list is fixed text.
const PS_PREFIX = (cwd) => `Set-Location -LiteralPath '${cwd}' -ErrorAction Stop; $global:LASTEXITCODE = $null; & `;
const PS_SUFFIX = '; $kordrunOk = $?; if ($null -ne $global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($kordrunOk) { exit 0 } else { exit 1 }';
const psLine = (cwd, ...quoted) => PS_PREFIX(cwd) + quoted.join(' ') + PS_SUFFIX;
const posixLine = (cwd, ...quoted) => `cd -- '${cwd}' && ` + quoted.join(' ');
// F001/R-3: under Git Bash (platform windows, shell posix) every command carries two bash per-command assignments that stop MSYS
// from rewriting argument values ("/x", "--opt=/x/y", "/a:/b", "//double", "-I/inc", "key=/v"). They apply to that one command
// only and are inherited by its own child processes. Linux POSIX and PowerShell lines are unchanged.
const GIT_BASH_ENV = "MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' ";
const gitBashLine = (cwd, ...quoted) => `cd -- '${cwd}' && ` + GIT_BASH_ENV + quoted.join(' ');

const GRADLE_ARGV = ['./gradlew.bat', ':composeApp:checkSharedSources'];
const WIN_ROOT = 'C:\\work\\repo';
const render = (overrides = {}) => renderCommand({ argv: GRADLE_ARGV, cwd: 'apps/mobile', repositoryRoot: WIN_ROOT, platform: 'windows', shell: 'powershell', ...overrides });

function assertRenderError(overrides, label) {
  assert.throws(() => render(overrides), error => {
    assert.ok(error instanceof TypeError, `${label}: TypeError expected, got ${error?.constructor?.name}`);
    assert.equal(error.code, 'ERR_KORDRUN_RENDER', label);
    return true;
  }, label);
}

test('AT-07 the supported shells are exactly powershell and posix', () => {
  assert.deepEqual([...SHELLS], ['powershell', 'posix']);
  assert.ok(Object.isFrozen(SHELLS));
});

test('AT-07 quoting primitives: single quotes are doubled for PowerShell and written as \'\\\'\' for POSIX', () => {
  assert.equal(quotePowerShell('plain'), "'plain'");
  assert.equal(quotePowerShell("it's"), "'it''s'");
  assert.equal(quotePowerShell("''"), "''''''");
  assert.equal(quotePosix('plain'), "'plain'");
  assert.equal(quotePosix("it's"), "'it'\\''s'");
  assert.equal(quotePosix("'"), "''\\'''");
});

test('C-05 PowerShell rendering golden strings (Windows root, exact R3.3 form, & always present)', () => {
  assert.equal(render(), psLine('C:\\work\\repo\\apps\\mobile', "'./gradlew.bat'", "':composeApp:checkSharedSources'"));
  assert.equal(render({ argv: ['./gradlew.bat', "it's"] }), psLine('C:\\work\\repo\\apps\\mobile', "'./gradlew.bat'", "'it''s'"));
  assert.equal(render({ cwd: '.' }), psLine('C:\\work\\repo', "'./gradlew.bat'", "':composeApp:checkSharedSources'"));
  assert.equal(render({ argv: ['node'] }), psLine('C:\\work\\repo\\apps\\mobile', "'node'"));
});

test('C-17 the PowerShell line stops on a failed Set-Location and resets LASTEXITCODE before the call', () => {
  const line = render();
  assert.ok(line.includes("Set-Location -LiteralPath 'C:\\work\\repo\\apps\\mobile' -ErrorAction Stop;"), line);
  assert.ok(line.indexOf('-ErrorAction Stop') < line.indexOf('& '), 'the directory change comes first');
  assert.ok(line.indexOf('$global:LASTEXITCODE = $null') < line.indexOf('& '), 'LASTEXITCODE is reset before the call operator');
  assert.ok(line.endsWith(PS_SUFFIX), 'the exit-status suffix is the R3.3 form');
  assert.equal(line.split('\n').length, 1, 'exactly one line');
});

test('C-06 POSIX rendering golden strings: Linux native path and Git Bash on Windows with C:/ and no backslashes', () => {
  assert.equal(render({ shell: 'posix', platform: 'linux', repositoryRoot: '/work/repo', argv: ['./gradlew', ':composeApp:checkSharedSources'] }),
    posixLine('/work/repo/apps/mobile', "'./gradlew'", "':composeApp:checkSharedSources'"));
  const gitBash = render({ shell: 'posix' });
  assert.equal(gitBash, gitBashLine('C:/work/repo/apps/mobile', "'./gradlew.bat'", "':composeApp:checkSharedSources'"));
  assert.ok(!gitBash.includes('\\'), 'backslashes are never rendered under Git Bash');
  assert.equal(render({ shell: 'posix', argv: ['./gradlew.bat', "it's"] }), gitBashLine('C:/work/repo/apps/mobile', "'./gradlew.bat'", "'it'\\''s'"));
  assert.equal(render({ shell: 'posix', cwd: '.' }), gitBashLine('C:/work/repo', "'./gradlew.bat'", "':composeApp:checkSharedSources'"));
  assert.equal(render({ shell: 'posix', platform: 'linux', repositoryRoot: '/work/repo', cwd: '.', argv: ['true'] }), posixLine('/work/repo', "'true'"));
});

test('C-06 the drive letter keeps its case and a UNC root renders natively for PowerShell', () => {
  assert.ok(render({ shell: 'posix', repositoryRoot: 'c:\\work\\repo' }).startsWith("cd -- 'c:/work/repo/apps/mobile' && "));
  assert.ok(render({ repositoryRoot: '\\\\server\\share\\repo' }).includes("-LiteralPath '\\\\server\\share\\repo\\apps\\mobile'"));
});

test('C-06 PowerShell on Linux (pwsh) uses the native path with the same exit-status form', () => {
  assert.equal(render({ platform: 'linux', repositoryRoot: '/work/repo' }), psLine('/work/repo/apps/mobile', "'./gradlew.bat'", "':composeApp:checkSharedSources'"));
});

test('nativeCwd resolves against the injected root for every platform and shell', () => {
  assert.equal(nativeCwd({ repositoryRoot: WIN_ROOT, cwd: 'apps/mobile', platform: 'windows', shell: 'powershell' }), 'C:\\work\\repo\\apps\\mobile');
  assert.equal(nativeCwd({ repositoryRoot: WIN_ROOT, cwd: 'apps/mobile', platform: 'windows', shell: 'posix' }), 'C:/work/repo/apps/mobile');
  assert.equal(nativeCwd({ repositoryRoot: WIN_ROOT, cwd: '.', platform: 'windows', shell: 'powershell' }), 'C:\\work\\repo');
  assert.equal(nativeCwd({ repositoryRoot: '/work/repo', cwd: 'a/b', platform: 'linux', shell: 'posix' }), '/work/repo/a/b');
  assert.equal(nativeCwd({ repositoryRoot: '/work/repo', cwd: 'a/b', platform: 'linux', shell: 'powershell' }), '/work/repo/a/b');
});

test('C-07 every element is one quoted literal: no glob, variable, substitution, operator or option handling', () => {
  const elements = ['app.dayflow.task.* extra', '$HOME', '$(x)', '`x`', '$env:X', ';', '&&', '-leading', '*', '?', '%PATH%', '|'];
  const argv = ['node', ...elements];
  const quotedPs = ["'node'", "'app.dayflow.task.* extra'", "'$HOME'", "'$(x)'", "'`x`'", "'$env:X'", "';'", "'&&'", "'-leading'", "'*'", "'?'", "'%PATH%'", "'|'"];
  assert.equal(render({ argv, cwd: '.' }), psLine('C:\\work\\repo', ...quotedPs));
  assert.equal(render({ argv, cwd: '.', shell: 'posix' }), gitBashLine('C:/work/repo', ...quotedPs));
  assert.equal(render({ argv, cwd: '.', shell: 'posix', platform: 'linux', repositoryRoot: '/r' }), posixLine('/r', ...quotedPs));
});

test('C-07b an injection attempt stays inside one quoted argument in both shells', () => {
  const element = "x'; echo hi; '";
  assert.equal(quotePowerShell(element), "'x''; echo hi; '''");
  assert.equal(quotePosix(element), "'x'\\''; echo hi; '\\'''");
  assert.equal(render({ argv: ['node', element], cwd: '.' }), psLine('C:\\work\\repo', "'node'", "'x''; echo hi; '''"));
  assert.equal(render({ argv: ['node', element], cwd: '.', shell: 'posix' }), gitBashLine('C:/work/repo', "'node'", "'x'\\''; echo hi; '\\'''"));
  // Every single quote is accounted for: the quoted form splits back into the original text.
  const quoted = quotePowerShell(element);
  assert.equal(quoted.slice(1, -1).replaceAll("''", "'"), element);
  assert.equal(quotePosix(element).slice(1, -1).replaceAll("'\\''", "'"), element);
});

test('C-13 path characters in the repository root are quoted, never interpreted', () => {
  const root = "C:\\wo'rk [x]\\$h ome\\é-repo";
  assert.equal(render({ repositoryRoot: root, cwd: 'a b/c[1]' }), psLine("C:\\wo''rk [x]\\$h ome\\é-repo\\a b\\c[1]", "'./gradlew.bat'", "':composeApp:checkSharedSources'"));
  assert.equal(render({ repositoryRoot: root, cwd: 'a b/c[1]', shell: 'posix' }),
    gitBashLine("C:/wo'\\''rk [x]/$h ome/é-repo/a b/c[1]", "'./gradlew.bat'", "':composeApp:checkSharedSources'"));
  const linux = "/wo'rk [x]/$h ome/é-repo";
  assert.equal(render({ repositoryRoot: linux, platform: 'linux', shell: 'posix', cwd: '.', argv: ['true'] }), posixLine("/wo'\\''rk [x]/$h ome/é-repo", "'true'"));
});

test('AT-07 the renderer does not mutate its input and is deterministic', () => {
  const argv = Object.freeze([...GRADLE_ARGV]);
  const first = renderCommand({ argv, cwd: 'apps/mobile', repositoryRoot: WIN_ROOT, platform: 'windows', shell: 'posix' });
  const second = renderCommand({ argv, cwd: 'apps/mobile', repositoryRoot: WIN_ROOT, platform: 'windows', shell: 'posix' });
  assert.equal(first, second);
  assert.deepEqual([...argv], GRADLE_ARGV);
});

test('AT-07 render errors: unknown shell, unknown platform', () => {
  for (const shell of ['cmd', 'bash', 'sh', 'POWERSHELL', '', undefined, null, 7]) assertRenderError({ shell }, `shell ${String(shell)}`);
  for (const platform of ['darwin', 'win32', 'macos', 'Windows', '', undefined, null]) assertRenderError({ platform }, `platform ${String(platform)}`);
});

test('AT-07 render errors: a root that is not absolute for its platform', () => {
  for (const repositoryRoot of ['', 'repo', 'work/repo', './repo', '\\work\\repo', '/work/repo', 'C:work', 'C:', undefined, null]) {
    assertRenderError({ repositoryRoot }, 'windows root ' + String(repositoryRoot));
  }
  for (const repositoryRoot of ['', 'repo', 'work/repo', './repo', 'C:\\work\\repo', undefined]) {
    assertRenderError({ repositoryRoot, platform: 'linux', shell: 'posix' }, 'linux root ' + String(repositoryRoot));
  }
});

test('AT-07 render errors: a cwd that is not "." or a clean POSIX relative path', () => {
  for (const cwd of ['..', '../x', 'a/../b', '/abs', 'C:/x', 'C:\\x', 'a\\b', 'a//b', 'a/', '', undefined, null, 5]) assertRenderError({ cwd }, 'cwd ' + JSON.stringify(cwd));
});

test('AT-07 render errors: empty argv, empty element, non-string element, non-array argv', () => {
  for (const argv of [[], [''], ['node', ''], ['', 'x'], [5], ['node', null], 'node', undefined, null]) assertRenderError({ argv }, 'argv ' + JSON.stringify(argv));
});

test('AT-07 render errors: control characters in an element or in the root', () => {
  for (const character of ['\n', '\r', '\t', '\0', '\x1b', '\x7f']) {
    assertRenderError({ argv: ['node', 'a' + character + 'b'] }, 'argv control ' + JSON.stringify(character));
    assertRenderError({ argv: ['no' + character + 'de'] }, 'a0 control ' + JSON.stringify(character));
    assertRenderError({ repositoryRoot: 'C:\\wo' + character + 'rk' }, 'root control ' + JSON.stringify(character));
    assertRenderError({ repositoryRoot: '/wo' + character + 'rk', platform: 'linux', shell: 'posix' }, 'linux root control ' + JSON.stringify(character));
  }
});

test('AT-07 the renderer does not re-implement the Windows argument rules (the loader owns them)', () => {
  // A trailing backslash and an embedded double quote are rejected by resolveCommandArgv, not here.
  assert.doesNotThrow(() => render({ argv: ['node', 'dir\\'] }));
  assert.doesNotThrow(() => render({ argv: ['node', 'a"b'] }));
  assert.doesNotThrow(() => render({ argv: ['./gradlew.bat', 'a&b'] }));
});

test('R-3 Git Bash lines carry exactly one MSYS_NO_PATHCONV/MSYS2_ARG_CONV_EXCL prefix before a0; Linux POSIX and PowerShell never do', () => {
  const argv = ['node', '/probe-leading-slash', '--opt=/x/y', '/a:/b', '//double', '-I/inc', 'key=/v', 'x;/y', '/', 'C:/kept'];
  const quoted = argv.map(value => "'" + value + "'");
  const bash = render({ shell: 'posix', argv, cwd: 'apps/mobile' });
  // Golden string: the assignments follow `&&` directly and precede the quoted a0; values are single-quoted, never rewritten.
  assert.equal(bash, "cd -- 'C:/work/repo/apps/mobile' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' " + quoted.join(' '));
  assert.equal(bash.split('MSYS_NO_PATHCONV=1').length, 2, 'applied once, per command, never as a global export');
  assert.ok(!/(^|[;&|]\s*)(export|set)\s/.test(bash), 'no export or set: the variables are per-command assignments');
  assert.ok(!bash.includes('\\'), 'backslashes are never rendered under Git Bash');
  for (const form of [
    render({ shell: 'posix', platform: 'linux', repositoryRoot: '/work/repo', argv, cwd: 'apps/mobile' }),
    render({ shell: 'powershell', argv, cwd: 'apps/mobile' }),
    render({ shell: 'powershell', platform: 'linux', repositoryRoot: '/work/repo', argv, cwd: 'apps/mobile' })
  ]) assert.ok(!form.includes('MSYS'), form);
  assert.equal(render({ shell: 'posix', platform: 'linux', repositoryRoot: '/work/repo', argv, cwd: 'apps/mobile' }), posixLine('/work/repo/apps/mobile', ...quoted));
  assert.equal(render({ shell: 'powershell', argv, cwd: 'apps/mobile' }), psLine('C:\\work\\repo\\apps\\mobile', ...argv.map(value => "'" + value + "'")));
});

test('R-3 the Git Bash prefix is the same for the repository root, a nested cwd and extra arguments; the exit status form is unchanged', () => {
  for (const cwd of ['.', 'apps/mobile', 'a b/c[1]']) {
    const line = render({ shell: 'posix', cwd, argv: ['./gradlew.bat', ':task', '/extra'] });
    assert.ok(line.includes("' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' './gradlew.bat' ':task' '/extra'"), line);
    assert.ok(line.startsWith("cd -- 'C:/work/repo"), line);
    assert.ok(!line.includes('kordrunOk') && !line.includes('LASTEXITCODE'), 'no PowerShell-style status handling in the Git Bash form: bash reports the command status itself');
  }
});
