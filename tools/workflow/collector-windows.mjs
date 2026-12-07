// Windows Task Scheduler helpers for the Kordrun token collector. taskXml/hiddenLauncher are pure; the
// scheduler runs schtasks.exe with argument arrays (no shell) through an injectable exec.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';

export const TEST_PREFIX = 'DayflowTest-';
const DURATION = /^P(?!$)(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+S)?)?$/;
// Last Result values that are not failures: success, running, never run, IgnoreNew refusal (0x800710E0).
export const NORMAL_LAST_RESULTS = new Set(['0', '267009', '267011', '-2147020576']);

const xml = value => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const unxml = value => String(value)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const isTestName = name => typeof name === 'string' && name.replace(/^\\/, '').startsWith(TEST_PREFIX);

// Quote one argument for CommandLineToArgvW / the MSVC runtime parser.
export function quoteArg(arg) {
  const text = String(arg);
  if (text !== '' && !/[\s"]/.test(text)) return text;
  let out = '"';
  let slashes = 0;
  for (const ch of text) {
    if (ch === '\\') { slashes += 1; continue; }
    out += ch === '"' ? '\\'.repeat(slashes * 2 + 1) + '"' : '\\'.repeat(slashes) + ch;
    slashes = 0;
  }
  return out + '\\'.repeat(slashes * 2) + '"';
}

export const commandLine = parts => parts.map(quoteArg).join(' ');

function timestamp(value, name) {
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(time)) throw new Error(`${name} must be a valid date`);
  return new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function duration(value, name) {
  if (typeof value !== 'string' || !DURATION.test(value)) throw new Error(`${name} must be an ISO 8601 duration`);
  return value;
}

/**
 * Collector task: a LogonTrigger (start at sign-in) plus a TimeTrigger from `startBoundary` repeating every
 * `restart.interval` (relaunch after a whole-process kill; IgnoreNew prevents duplicates). Test tasks
 * (DayflowTest-*) must pass `endBoundary`, which is put on every trigger, and may set deleteExpiredTaskAfter.
 */
export function taskXml({
  taskName, userId, command, args = [], workingDirectory, description = 'Dayflow token collector',
  restart = { kind: 'repetition', interval: 'PT5M' }, startBoundary = new Date(), endBoundary, deleteExpiredTaskAfter,
}) {
  if (!userId || !command) throw new Error('userId and command are required');
  if (isTestName(taskName) && !endBoundary) throw new Error(`${TEST_PREFIX} tasks require endBoundary`);
  if (deleteExpiredTaskAfter !== undefined && !endBoundary) throw new Error('deleteExpiredTaskAfter requires endBoundary');
  if (restart?.kind !== 'repetition') throw new Error("restart.kind must be 'repetition'");
  const interval = duration(restart.interval, 'restart.interval');
  const start = timestamp(startBoundary, 'startBoundary');
  const end = endBoundary ? `\n      <EndBoundary>${timestamp(endBoundary, 'endBoundary')}</EndBoundary>` : '';
  if (endBoundary && Date.parse(timestamp(endBoundary, 'endBoundary')) <= Date.parse(start)) {
    throw new Error('endBoundary must be after startBoundary');
  }
  const expire = deleteExpiredTaskAfter !== undefined
    ? `\n    <DeleteExpiredTaskAfter>${duration(deleteExpiredTaskAfter, 'deleteExpiredTaskAfter')}</DeleteExpiredTaskAfter>`
    : '';
  const argText = commandLine(args);
  const workDir = workingDirectory ? `\n      <WorkingDirectory>${xml(workingDirectory)}</WorkingDirectory>` : '';
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>${xml(description)}</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>${end}
      <Enabled>true</Enabled>
      <UserId>${xml(userId)}</UserId>
    </LogonTrigger>
    <TimeTrigger>
      <StartBoundary>${start}</StartBoundary>${end}
      <Repetition>
        <Interval>${interval}</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xml(userId)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>${expire}
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(command)}</Command>${argText ? `\n      <Arguments>${xml(argText)}</Arguments>` : ''}${workDir}
    </Exec>
  </Actions>
</Task>
`;
}

/**
 * Default task names of existing (Dayflow) installs. New code never creates them; install refuses while one
 * exists, because replacing a live collector is a later roadmap step (service upgrade).
 */
export const LEGACY_TASK_NAMES = Object.freeze(['Dayflow\\TokenCollector', 'DayflowTokenCollector']);

/**
 * The registered name is index 1, the cleanup-only candidate index 0 (plan 003 M8, decision J0-4).
 * Default: ['Kordrun\\TokenCollector', 'KordrunTokenCollector']; a base gives root-level [base-a, base-b].
 * Existing installs keep the names recorded in their install.json (task_candidates).
 */
export function candidateTaskNames(base) {
  if (base === undefined) return ['Kordrun\\TokenCollector', 'KordrunTokenCollector'];
  if (typeof base !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/.test(base)) throw new Error('Invalid task name base.');
  return [base + '-a', base + '-b'];
}

// Build a launcher that starts node without a visible console window (spike S1, decision J0-3).
// conhost: the task process is conhost.exe, which hosts node headlessly and lives as long as node.
// wscript (fallback): a JScript file runs node with window style 0 and waits, propagating the exit code.
export function hiddenLauncher({ mode = 'conhost', nodePath, script, args = [], launcherPath, systemRoot = 'C:\\Windows' }) {
  if (!nodePath || !script) throw new Error('nodePath and script are required');
  const system32 = win32.join(systemRoot, 'System32');
  if (mode === 'conhost') {
    return { command: win32.join(system32, 'conhost.exe'), args: ['--headless', nodePath, script, ...args], files: [] };
  }
  if (mode === 'wscript') {
    const path = launcherPath ?? win32.join(win32.dirname(script.replace(/\//g, '\\')), 'dayflow-collector-launcher.js');
    const line = commandLine([nodePath, script, ...args]);
    // WshShell.Run expands %VAR% references, which would silently change paths.
    if (line.includes('%')) throw new Error('wscript launcher cannot run a command line containing %');
    const content = [
      '// Generated by Dayflow collector install. Runs node hidden and waits for it.',
      'var shell = new ActiveXObject("WScript.Shell");',
      `WScript.Quit(shell.Run(${JSON.stringify(line)}, 0, true));`,
      '',
    ].join('\r\n');
    return { command: win32.join(system32, 'wscript.exe'), args: ['//B', '//Nologo', path], files: [{ path, content }] };
  }
  throw new Error("mode must be 'conhost' or 'wscript'");
}

const csvFields = line => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map(match => match[1].replace(/""/g, '"'));
const tag = (text, name) => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1];

/** schtasks.exe wrapper. With `requirePrefix`, every name-taking call refuses other names before exec. */
export function createScheduler({ exec = execFileSync, requirePrefix } = {}) {
  const run = args => String(exec('schtasks.exe', args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) ?? '');
  const checked = name => {
    if (typeof name !== 'string' || !name) throw new Error('A task name is required.');
    if (requirePrefix !== undefined && (!name.startsWith(requirePrefix) || name.includes('\\'))) {
      throw new Error(`Refusing task name outside the ${requirePrefix} prefix while KORDRUN_REQUIRE_OVERRIDES or DAYFLOW_REQUIRE_OVERRIDES is 1.`);
    }
    return name;
  };
  return {
    create(name, text) {
      checked(name);
      const dir = mkdtempSync(join(tmpdir(), 'dayflow-task-'));
      try {
        const file = join(dir, 'task.xml');
        writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
        return run(['/Create', '/TN', name, '/XML', file, '/F']);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    },
    run: name => run(['/Run', '/TN', checked(name)]),
    end: name => run(['/End', '/TN', checked(name)]),
    enable: name => run(['/Change', '/TN', checked(name), '/ENABLE']),
    disable: name => run(['/Change', '/TN', checked(name), '/DISABLE']),
    remove: name => run(['/Delete', '/TN', checked(name), '/F']),
    query(name) {
      checked(name);
      let text;
      try { text = run(['/Query', '/TN', name, '/XML']); } catch { return { exists: false }; }
      if (!/<Task[\s>]/.test(text)) return { exists: false };
      const settings = tag(text, 'Settings') ?? '';
      const command = unxml(tag(text, 'Command') ?? '');
      const args = unxml(tag(text, 'Arguments') ?? '');
      const result = { exists: true, enabled: tag(settings, 'Enabled') !== 'false', actionCommand: (command + ' ' + args).trim() };
      try {
        const row = csvFields(run(['/Query', '/TN', name, '/FO', 'CSV', '/NH', '/V']).split(/\r?\n/).find(Boolean) ?? '');
        if (row.length > 6) Object.assign(result, { state: row[3], lastResult: row[6] });
      } catch { /* details are optional */ }
      return result;
    },
    list(prefix = '') {
      const names = run(['/Query', '/FO', 'CSV', '/NH']).split(/\r?\n/)
        .map(line => csvFields(line)[0]).filter(Boolean).map(name => name.replace(/^\\/, ''));
      return [...new Set(names.filter(name => name.startsWith(prefix)))];
    },
  };
}
