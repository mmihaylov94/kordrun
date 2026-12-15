// The only new Kordrun module that starts processes (plan revision 2, sections 2.6 and 2.7). verify-run.mjs and
// ci-wait.mjs receive these functions through their deps and import neither this module nor child_process.
// - runLine: one rendered verification line through the declared shell, started with shell:false, a fixed argument list
//   and stdin ignored; per-command timeout with a process-tree kill; output streamed into a raw hash and a bounded tail.
// - ghRead: one read-only gh call from a closed template list with strict parameter checks; nothing else is reachable.
// Nothing here builds a shell string from request text: the line is the runtime's own rendering of committed argv.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

const DEFAULT_TAIL = 64 * 1024;
const KILL_GRACE_MS = 10_000;
const CLOSE_GRACE_MS = 15_000;
const GH_TIMEOUT_MS = 60_000;
const GH_MAX_BUFFER = 32 * 1024 * 1024;
/** Exit status recorded for a gh call that hit its timeout (a non-negative integer, as the CI bundle requires). */
export const GH_TIMEOUT_EXIT = 124;

/**
 * An executable candidate: a regular file, following symbolic links (D028: Ubuntu's /bin/sh is a link to dash and pwsh is
 * usually /usr/bin/pwsh, a link into its install directory). Following links weakens nothing: the candidates are fixed
 * system locations or PATH entries, spawn follows the link anyway, and a dangling link or a link to a directory is still
 * refused. The lstat check (the only check before D028) is kept as a fallback so that nothing accepted before is refused
 * now. F5, observed on Windows 11 with Node 26.13.1: an app execution alias under %LOCALAPPDATA%\Microsoft\WindowsApps
 * fails stat with EACCES and lstat reports it as a symbolic link (isFile() false), so such aliases are not accepted, as
 * before D028; the fallback does not change that.
 */
const isFile = path => {
  try { if (statSync(path).isFile()) return true; } catch { /* dangling link or unreadable: try lstat */ }
  try { return lstatSync(path).isFile(); } catch { return false; }
};
const lower = value => String(value ?? '').toLowerCase();

/**
 * PATH lookup of a file name; `skip(dir)` excludes directories (for example the WSL launcher locations).
 * F6: entries that are not absolute (empty, `.`, `bin`, `C:tools`) are skipped, so the lookup never depends on the
 * working directory. F4: `skip` also applies to the directory of the candidate's resolved target, so a link placed in
 * another PATH directory that points into an excluded one (System32\bash.exe, a WindowsApps launcher) is skipped too.
 * A candidate whose target cannot be resolved is judged by its PATH directory alone, as before.
 */
function findOnPath(name, env, skip = () => false) {
  const path = env.PATH ?? env.Path ?? env.path ?? '';
  for (const dir of String(path).split(delimiter)) {
    if (!dir || !isAbsolute(dir) || skip(dir)) continue;
    const candidate = join(dir, name);
    if (!isFile(candidate)) continue;
    let target = null;
    try { target = realpathSync(candidate); } catch { /* unresolvable: the PATH directory decides */ }
    if (target !== null && skip(dirname(target))) continue;
    return candidate;
  }
  return null;
}

/**
 * The executable for a declared shell, or { ok: false, code: 'shell-unavailable', message }.
 * powershell: pwsh from PATH; on Windows only, powershell.exe (PATH, then %SystemRoot%) when pwsh is missing.
 * posix on Linux: /bin/sh. posix on Windows: bash.exe from PATH, skipping %SystemRoot%\System32 and WindowsApps (the WSL
 * launchers), then the Git for Windows default location. `label` is a short, path-free name written into evidence:
 * pwsh, powershell.exe, bash.exe or sh (Linux /bin/sh).
 */
export function resolveShell(shell, { platform = process.platform, env = process.env } = {}) {
  const windows = platform === 'win32';
  const unavailable = message => ({ ok: false, code: 'shell-unavailable', message });
  if (shell === 'powershell') {
    const pwsh = findOnPath(windows ? 'pwsh.exe' : 'pwsh', env);
    if (pwsh) return { ok: true, shell, executable: pwsh, label: 'pwsh' };
    if (windows) {
      const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows';
      const legacy = findOnPath('powershell.exe', env) ?? [join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')].find(isFile) ?? null;
      if (legacy) return { ok: true, shell, executable: legacy, label: 'powershell.exe' };
    }
    return unavailable(windows ? 'neither pwsh nor powershell.exe was found' : 'pwsh was not found on PATH');
  }
  if (shell === 'posix') {
    if (!windows) return isFile('/bin/sh') ? { ok: true, shell, executable: '/bin/sh', label: 'sh' } : unavailable('/bin/sh was not found');
    const systemRoot = lower(env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows').replace(/[\\/]+$/, '');
    const skip = dir => {
      const value = lower(dir).replaceAll('/', '\\').replace(/[\\]+$/, '');
      return value.startsWith(systemRoot.replaceAll('/', '\\') + '\\system32') || /\\windowsapps$/.test(value);
    };
    const programFiles = env.ProgramFiles ?? env.PROGRAMFILES ?? 'C:\\Program Files';
    const bash = findOnPath('bash.exe', env, skip) ?? [join(programFiles, 'Git', 'bin', 'bash.exe')].find(isFile) ?? null;
    return bash ? { ok: true, shell, executable: bash, label: 'bash.exe' } : unavailable('Git Bash (bash.exe outside System32) was not found');
  }
  return unavailable('unknown shell ' + JSON.stringify(String(shell).slice(0, 40)));
}

/**
 * Prepended to every PowerShell line. Windows PowerShell started with -EncodedCommand and a redirected stderr writes
 * progress and error records as #< CLIXML: progress is switched off, and a terminating error (a failed Set-Location,
 * a missing command) is written as plain text to the raw stderr handle and exits 1, the status the rendered line's
 * own suffix reports for it. Native command output and exit statuses are untouched.
 */
export const POWERSHELL_PREAMBLE = "$ProgressPreference = 'SilentlyContinue'; trap { [Console]::Error.WriteLine(($_ | Out-String).TrimEnd()); exit 1 }; ";

/** The fixed argument list for one line. PowerShell gets the line as -EncodedCommand (base64 of UTF-16LE), never as text. */
export function shellArguments(resolved, line) {
  if (typeof line !== 'string' || !line || line.includes('\0')) throw new TypeError('A rendered line is required.');
  if (resolved.shell === 'powershell') {
    // Plain text only: no progress records, and errors as text rather than #< CLIXML serialization on redirected stderr.
    const script = POWERSHELL_PREAMBLE + line;
    return ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  }
  return ['-c', line];
}

/** Streamed capture: SHA-256 and byte count of everything, plus the last `limit` bytes. */
function capture(limit) {
  const hash = createHash('sha256');
  let bytes = 0, chunks = [], kept = 0;
  return {
    push(chunk) {
      hash.update(chunk);
      bytes += chunk.length;
      chunks.push(chunk); kept += chunk.length;
      while (chunks.length > 1 && kept - chunks[0].length >= limit) { kept -= chunks[0].length; chunks.shift(); }
    },
    done() {
      let tail = Buffer.concat(chunks);
      if (tail.length > limit) tail = tail.subarray(tail.length - limit);
      return { raw_sha256: hash.digest('hex'), bytes, tail, truncated: bytes > tail.length };
    },
  };
}

/** Kill the whole process tree: taskkill /T /F on Windows; SIGTERM, then SIGKILL after 10 s, to the process group elsewhere. */
function killTree(child, platform, env) {
  if (!child.pid) return;
  if (platform === 'win32') {
    const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows';
    const taskkill = [join(systemRoot, 'System32', 'taskkill.exe')].find(isFile) ?? 'taskkill.exe';
    try { execFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false }, () => {}); } catch { /* best effort */ }
    return;
  }
  try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } }
  const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } }, KILL_GRACE_MS);
  timer.unref?.();
}

/** Immediate, synchronous tree kill for interrupts and process exit (no grace period is possible there). */
function killTreeNow(child, platform, env) {
  if (!child?.pid) return;
  if (platform !== 'win32') {
    // R2: the group is signalled even after the shell has exited, because its grandchildren can still hold the output
    // pipes open (up to CLOSE_GRACE_MS) in the same process group. ESRCH (the group is gone) is ignored.
    try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
      if (error?.code !== 'ESRCH' && child.exitCode === null && child.signalCode === null) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    }
    return;
  }
  // Windows: taskkill /T walks the tree from the shell, so it needs the shell to be running.
  if (child.exitCode !== null || child.signalCode !== null) return;
  const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:' + String.fromCharCode(92) + 'Windows';
  const taskkill = [join(systemRoot, 'System32', 'taskkill.exe')].find(isFile) ?? 'taskkill.exe';
  try { execFileSync(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore', timeout: 10_000 }); } catch { /* best effort */ }
}
const INTERRUPTS = { SIGINT: 2, SIGTERM: 15, SIGHUP: 1, SIGBREAK: 21 };

/**
 * M1: while a command runs, an interrupt of this runtime (SIGINT, SIGTERM, SIGHUP, SIGBREAK) or its exit kills the
 * command's process tree first; on a signal the runtime then exits with 128 + the signal number. A hard kill of the
 * runtime (SIGKILL, TerminateProcess, closing the console abruptly) bypasses every handler and can leave the command
 * running until it ends; verify run records the command's PID in state.json so a retry refuses while it is alive.
 */
function guardInterrupts(child, platform, env) {
  const handlers = [];
  for (const [signal, number] of Object.entries(INTERRUPTS)) {
    if (signal === 'SIGBREAK' && platform !== 'win32') continue;
    const handler = () => { killTreeNow(child, platform, env); release(); process.exit(128 + number); };
    try { process.on(signal, handler); handlers.push([signal, handler]); } catch { /* signal not supported here */ }
  }
  const onExit = () => killTreeNow(child, platform, env);
  process.on('exit', onExit);
  handlers.push(['exit', onExit]);
  function release() { for (const [name, handler] of handlers.splice(0)) process.removeListener(name, handler); }
  return release;
}

const pidAlive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
};
/** Windows: [pid, parentPid, creationMs] of every process (Win32_Process through Windows PowerShell), or null. */
function windowsProcessTable(env) {
  const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:' + String.fromCharCode(92) + 'Windows';
  const executable = [join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')].find(isFile);
  if (!executable) return null;
  const script = "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; " +
    'Get-CimInstance -ClassName Win32_Process | ForEach-Object { $c = 0; if ($_.CreationDate) { $c = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }; ' +
    "'{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $c }";
  try {
    const text = execFileSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' });
    return text.split(/\r?\n/).map(line => line.trim().split(/\s+/).map(Number)).filter(row => row.length === 3 && row.every(Number.isSafeInteger));
  } catch { return null; }
}

/**
 * M1: whether a recorded process, or with `tree` a command started by it, is still running. Without `tree`: a plain PID
 * check. With `tree`: on Linux the process group (runLine starts commands detached, so the shell's PID is the group ID);
 * on Windows the shell itself, or any process it started that was created at or after `sinceMs` (less 2 s), because a
 * hard kill of the runtime ends the shell (Node's job object) while the command it started keeps running. F3: when that
 * process listing fails or is unavailable the answer is the string 'unknown' (not provably stopped), never false; verify
 * run then refuses with run-status-unknown. `listProcesses(env)` is injectable (tests force a failure by returning null).
 * A reused process ID can make the answer conservative.
 * Returns true, false or (tree on Windows only) 'unknown'.
 */
export function processAlive(pid, { tree = false, sinceMs = null, platform = process.platform, env = process.env, listProcesses = windowsProcessTable } = {}) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  if (pidAlive(pid)) return true;
  if (!tree) return false;
  if (platform !== 'win32') {
    try { process.kill(-pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
  }
  let table;
  try { table = listProcesses(env); } catch { table = null; }
  if (!Array.isArray(table)) return 'unknown';
  // The shell has ended, so only processes it started directly still name it as their parent (Windows keeps the parent ID
  // of an orphan); an intermediate that has also ended hides its own children, so the search is one level deep.
  const floor = Number.isFinite(sinceMs) ? sinceMs - 2000 : -Infinity;
  return table.some(([id, parentId, created]) => parentId === pid && id !== pid && id !== process.pid && created >= floor);
}

/**
 * Run one rendered line through a resolved shell (resolveShell). Resolves, never rejects, to
 * { exit_status: integer|null, timed_out, error: null|code, started_ms, finished_ms, stdout: capture, stderr: capture }
 * where capture = { raw_sha256, bytes, tail: Buffer, truncated }. stdin is ignored; the working directory is `cwd` (the
 * line changes to its own directory). On timeout the process tree is killed and exit_status is null. onStart(pid) is called
 * once the process has started (verify run records the PID); interrupts of the runtime kill the tree (guardInterrupts).
 * onOutput(stream, chunk), when given, also receives every stdout ('stdout') and stderr ('stderr') chunk as it arrives, in
 * addition to the capture (verify run's structured output digest); an error it throws is ignored and never affects the run.
 */
export function runLine({ shell, line, cwd, timeoutMs, env = process.env, tailBytes = DEFAULT_TAIL, platform = process.platform, now = Date.now, onStart = null,
  onOutput = null }) {
  return new Promise(resolvePromise => {
    const out = capture(tailBytes), err = capture(tailBytes);
    const startedMs = now();
    let child, timedOut = false, settled = false, timer = null, closeTimer = null, spawnError = null, release = () => {};
    const finish = exitStatus => {
      if (settled) return;
      settled = true;
      release();
      if (timer) clearTimeout(timer);
      if (closeTimer) clearTimeout(closeTimer);
      resolvePromise({ exit_status: timedOut ? null : exitStatus, timed_out: timedOut, error: spawnError, started_ms: startedMs, finished_ms: now(),
        stdout: out.done(), stderr: err.done() });
    };
    try {
      child = spawn(shell.executable, shellArguments(shell, line), {
        cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: platform !== 'win32',
      });
    } catch (error) {
      spawnError = typeof error?.code === 'string' ? error.code : 'spawn-failed';
      finish(null);
      return;
    }
    release = guardInterrupts(child, platform, env);
    if (typeof onStart === 'function' && child.pid) onStart(child.pid);
    const observe = (stream, chunk) => { if (typeof onOutput === 'function') { try { onOutput(stream, chunk); } catch { /* advisory only */ } } };
    child.stdout.on('data', chunk => { out.push(chunk); observe('stdout', chunk); });
    child.stderr.on('data', chunk => { err.push(chunk); observe('stderr', chunk); });
    child.on('error', error => { spawnError = typeof error?.code === 'string' ? error.code : 'spawn-failed'; finish(null); });
    let exitCode = null;
    child.on('exit', code => {
      exitCode = Number.isInteger(code) ? code : null;
      // A grandchild that keeps the pipes open must not hold the runner forever.
      closeTimer = setTimeout(() => finish(exitCode), CLOSE_GRACE_MS);
      closeTimer.unref?.();
    });
    child.on('close', code => finish(Number.isInteger(code) ? code : exitCode));
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => { timedOut = true; killTree(child, platform, env); }, timeoutMs);
    }
  });
}

// ---------------------------------------------------------------------------------------------------------
// gh: closed template list (read-only). Placeholders: {PR}, {REPO} (--repo SLUG, or nothing when the slug is null), {SHA},
// {SLUG} and {BRANCH} inside api paths. Nothing outside this table can be requested.

export const GH_TEMPLATES = Object.freeze({
  pr_view: Object.freeze(['pr', 'view', '{PR}', '{REPO}', '--json', 'headRefOid,baseRefName,isDraft,url,state,statusCheckRollup']),
  head_recheck: Object.freeze(['pr', 'view', '{PR}', '{REPO}', '--json', 'headRefOid']),
  run_list: Object.freeze(['run', 'list', '{REPO}', '--commit', '{SHA}', '--json', 'databaseId,headSha,status,conclusion,workflowName,event,url']),
  rulesets: Object.freeze(['api', 'repos/{SLUG}/rules/branches/{BRANCH}']),
  branch: Object.freeze(['api', 'repos/{SLUG}/branches/{BRANCH}']),
  branch_protection: Object.freeze(['api', 'repos/{SLUG}/branches/{BRANCH}/protection']),
  check_runs: Object.freeze(['api', 'repos/{SLUG}/commits/{SHA}/check-runs', '--paginate', '--slurp']),
});
const PARAMETERS = {
  pr_view: ['pr', 'slug'], head_recheck: ['pr', 'slug'], run_list: ['sha', 'slug'],
  rulesets: ['slug', 'branch'], branch: ['slug', 'branch'], branch_protection: ['slug', 'branch'], check_runs: ['slug', 'sha'],
};
const API_KINDS = new Set(['rulesets', 'branch', 'branch_protection', 'check_runs']);
const CHECKS = {
  pr: value => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value),
  // No empty, "." or ".." path segment in a slug or branch (m2): both are placed inside api paths.
  slug: value => typeof value === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value) && !value.startsWith('-') && cleanSegments(value),
  branch: value => typeof value === 'string' && value.length <= 255 && /^[A-Za-z0-9._/-]+$/.test(value) && !value.startsWith('-') && !value.includes('..') && cleanSegments(value),
  sha: value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value),
};
function cleanSegments(value) { return value.split('/').every(part => part !== '' && part !== '.' && part !== '..'); }
/**
 * Mirror of the slug/branch checks for callers that must not import this module (ci wait validates before polling, M2).
 * Returns the names of the invalid parameters ([] when valid). Kept in step with ghArgs by tests.
 */
export function ghParameterProblems({ slug = null, branch = null } = {}) {
  const problems = [];
  if (slug !== null && !CHECKS.slug(slug)) problems.push('slug');
  if (branch !== null && !CHECKS.branch(branch)) problems.push('branch');
  return problems;
}
function parameterError(message) { return Object.assign(new TypeError(message), { code: 'ERR_KORDRUN_GH_PARAMETER' }); }

/** The argv (without "gh") for one template, after strict parameter checks. A null slug omits --repo; api kinds need a slug. */
export function ghArgs(kind, params = {}) {
  if (!Object.hasOwn(GH_TEMPLATES, kind)) throw parameterError('unknown gh read kind ' + JSON.stringify(String(kind).slice(0, 40)));
  if (params === null || typeof params !== 'object' || Array.isArray(params)) throw parameterError('gh parameters must be an object');
  for (const key of Object.keys(params)) if (!PARAMETERS[kind].includes(key)) throw parameterError(kind + ' takes no parameter ' + JSON.stringify(key));
  const value = { ...params, pr: params.pr === undefined || params.pr === null ? params.pr : String(params.pr) };
  for (const key of PARAMETERS[kind]) {
    if (key === 'slug' && (value.slug === null || value.slug === undefined) && !API_KINDS.has(kind)) continue;
    if (!CHECKS[key](value[key])) throw parameterError(kind + ': invalid ' + key);
  }
  const out = [];
  for (const part of GH_TEMPLATES[kind]) {
    if (part === '{PR}') out.push(value.pr);
    else if (part === '{REPO}') { if (value.slug) out.push('--repo', value.slug); }
    else if (part === '{SHA}') out.push(value.sha);
    // Branch names are URL-encoded in REST paths (feat/x is feat%2Fx).
    else out.push(part.replace('{SLUG}', value.slug ?? '').replace('{BRANCH}', encodeURIComponent(value.branch ?? '')).replace('{SHA}', value.sha ?? ''));
  }
  return out;
}

/**
 * One read-only gh call. Resolves to { kind, argv, exit_status, stdout: Buffer, stderr: Buffer } or, when gh cannot be
 * started, { kind, argv, unavailable: true, error }. Timeout 60 s (exit_status 124); prompts, pagers, colour and update
 * notices are disabled through the environment.
 */
export function ghRead(kind, params, { cwd, env = process.env, timeoutMs = GH_TIMEOUT_MS } = {}) {
  const argv = ghArgs(kind, params);
  const childEnv = { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', GH_PAGER: '', PAGER: '' };
  return new Promise(resolvePromise => {
    try {
      execFile('gh', argv, { cwd, env: childEnv, timeout: timeoutMs, maxBuffer: GH_MAX_BUFFER, encoding: 'buffer', windowsHide: true, shell: false },
        (error, stdout, stderr) => {
          const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? '');
          let errText = Buffer.isBuffer(stderr) ? stderr : Buffer.from(stderr ?? '');
          if (error?.code === 'ENOENT') { resolvePromise({ kind, argv, unavailable: true, error: 'ENOENT' }); return; }
          if (!error) { resolvePromise({ kind, argv, exit_status: 0, stdout: out, stderr: errText }); return; }
          if (error.killed || error.signal) {
            errText = Buffer.concat([errText, Buffer.from('\nkordrun: gh did not finish within ' + Math.round(timeoutMs / 1000) + ' s\n')]);
            resolvePromise({ kind, argv, exit_status: GH_TIMEOUT_EXIT, stdout: out, stderr: errText });
            return;
          }
          resolvePromise({ kind, argv, exit_status: Number.isInteger(error.code) && error.code >= 0 ? error.code : 1, stdout: out, stderr: errText });
        });
    } catch (error) {
      resolvePromise({ kind, argv, unavailable: true, error: typeof error?.code === 'string' ? error.code : 'spawn-failed' });
    }
  });
}
