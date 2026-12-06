// Pure shell rendering for configured commands (contract section 7, PowerShell form as amended by U-1/R3.3).
// It never executes anything. The argv comes from resolveCommandArgv, which owns the Windows argument rules;
// this module adds only the absolute native cwd, quoting and the shell form.

export const SHELLS = Object.freeze(['powershell', 'posix']);
export const PLATFORMS = Object.freeze(['windows', 'linux']);
const CONTROL = /[\u0000-\u001f\u007f]/u;
// PowerShell's tokenizer also treats these as single quotes inside a single-quoted string; doubling each one keeps
// the element literal. ASCII-only text is affected exactly as the contract states ("' doubled").
const PS_QUOTES = /['‘’‚‛]/gu;
const GIT_BASH_LITERAL = "MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' ";
const PS_SUFFIX ='; $kordrunOk = $?; if ($null -ne $global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($kordrunOk) { exit 0 } else { exit 1 }';

function renderError(message) {
  return Object.assign(new TypeError(message), { code: 'ERR_KORDRUN_RENDER' });
}
function checkText(value, label) {
  if (typeof value !== 'string' || value === '') throw renderError(label + ' must be a non-empty string.');
  if (CONTROL.test(value)) throw renderError(label + ' contains a control character.');
}

export function quotePowerShell(text) {
  if (typeof text !== 'string') throw renderError('Only strings can be quoted.');
  return "'" + text.replace(PS_QUOTES, quote => quote + quote) + "'";
}
export function quotePosix(text) {
  if (typeof text !== 'string') throw renderError('Only strings can be quoted.');
  return "'" + text.replaceAll("'", "'\\''") + "'";
}

const windowsRoot = root => /^[A-Za-z]:[\\/]/.test(root) || /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.test(root);

/** Absolute directory for the line. Windows roots are native (\); Git Bash (windows + posix) uses / with the drive kept. */
export function nativeCwd({ repositoryRoot, cwd, platform, shell } = {}) {
  if (!PLATFORMS.includes(platform)) throw renderError('Unknown platform.');
  if (!SHELLS.includes(shell)) throw renderError('Unknown shell.');
  checkText(repositoryRoot, 'The repository root');
  checkText(cwd, 'The command cwd');
  const parts = cwd === '.' ? [] : cwd.split('/');
  if (cwd !== '.' && (cwd.startsWith('/') || /[\\:]/.test(cwd) || parts.some(part => part === '' || part === '.' || part === '..'))) {
    throw renderError('The command cwd must be "." or a clean repository-relative POSIX path.');
  }
  let path;
  if (platform === 'windows') {
    if (!windowsRoot(repositoryRoot)) throw renderError('The repository root must be an absolute Windows path (drive letter or UNC).');
    let base = repositoryRoot.replaceAll('/', '\\');
    if (/^[A-Za-z]:\\+$/.test(base)) base = base.slice(0, 2);
    else base = base.replace(/\\+$/, '');
    path = parts.length ? base + '\\' + parts.join('\\') : (/^[A-Za-z]:$/.test(base) ? base + '\\' : base);
    if (shell === 'posix') path = path.replaceAll('\\', '/');
  } else {
    if (!repositoryRoot.startsWith('/')) throw renderError('The repository root must be an absolute POSIX path.');
    const base = repositoryRoot.replace(/\/+$/, '');
    path = parts.length ? base + '/' + parts.join('/') : (base || '/');
  }
  return path;
}

/**
 * One line for the agent's own shell tool. PowerShell keeps the native exit status (R3.3); POSIX && keeps it exactly.
 * Git Bash (windows + posix) adds MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' before the quoted argv (F001 R-3).
 */
export function renderCommand({ argv, cwd, repositoryRoot, platform, shell } = {}) {
  if (!Array.isArray(argv) || argv.length === 0) throw renderError('argv must be a non-empty array.');
  argv.forEach((element, index) => checkText(element, 'argv element ' + index));
  const directory = nativeCwd({ repositoryRoot, cwd, platform, shell });
  if (shell === 'powershell') {
    return 'Set-Location -LiteralPath ' + quotePowerShell(directory) + ' -ErrorAction Stop; $global:LASTEXITCODE = $null; & ' +
      argv.map(quotePowerShell).join(' ') + PS_SUFFIX;
  }
  // Git Bash (MSYS) rewrites POSIX-looking arguments for native programs (/x, --opt=/x, key=/v, //y, -I/inc …).
  // Per-command assignments switch that off for this one command only; they are not set in the calling shell, but
  // the command's own child processes inherit them. Applied to every Git Bash line for one predictable form.
  const prefix = platform === 'windows' ? GIT_BASH_LITERAL : '';
  return 'cd -- ' + quotePosix(directory) + ' && ' + prefix + argv.map(quotePosix).join(' ');
}
