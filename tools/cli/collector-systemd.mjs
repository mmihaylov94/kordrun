// User systemd services in WSL. The packaged CLI supplies this scheduler to the shared collector lifecycle.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { KordrunError } from './errors.mjs';

export const WSL_SERVICE_NAME = 'kordrun-collector';
const UNIT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$/;
const OWNER = '# Kordrun collector ';

const fail = (reason, message) => { throw new KordrunError(reason, message, 'collector'); };
export const validUnitName = name => typeof name === 'string' && UNIT_NAME.test(name) && !name.endsWith('.service');

function argument(value) {
  if (typeof value !== 'string' || value.length === 0 || /[\u0000-\u001f\u007f]/.test(value)) {
    fail('collector-unit-invalid', 'The WSL service command contains an invalid path.');
  }
  return '"' + value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%').replace(/\$/g, '$$$$') + '"';
}

export function collectorUnit({ install_dir, node_path }) {
  if (typeof install_dir !== 'string' || typeof node_path !== 'string' || !isAbsolute(install_dir) || !isAbsolute(node_path)) {
    fail('collector-unit-invalid', 'The WSL service requires absolute paths to the installed collector and Node.');
  }
  const owner = { install_dir: resolve(install_dir), node_path: resolve(node_path) };
  const argv = [owner.node_path, join(owner.install_dir, 'app', 'collector.mjs'), 'run', '--config', join(owner.install_dir, 'install.json')];
  return [
    OWNER + JSON.stringify(owner),
    '[Unit]', 'Description=Kordrun token collector',
    '', '[Service]', 'Type=simple', 'ExecStart=' + argv.map(argument).join(' '),
    'Restart=on-failure', 'RestartSec=2s', 'KillMode=mixed', 'TimeoutStopSec=15s', 'UMask=0077',
    '', '[Install]', 'WantedBy=default.target', '',
  ].join('\n');
}

function diskUnit(file) {
  let stat;
  try { stat = lstatSync(file); } catch (error) {
    if (error.code === 'ENOENT') return { exists: false };
    throw error;
  }
  if (!stat.isFile() || stat.size > 16384) return { exists: true };
  const text = readFileSync(file, 'utf8');
  if (!text.startsWith(OWNER)) return { exists: true };
  try {
    const owner = JSON.parse(text.slice(OWNER.length, text.indexOf('\n')));
    return { exists: true, owner: collectorUnit(owner) === text ? owner : null };
  } catch { return { exists: true }; }
}

function properties(text) {
  return Object.fromEntries(String(text ?? '').split(/\r?\n/).flatMap(line => {
    const split = line.indexOf('=');
    return split > 0 ? [[line.slice(0, split), line.slice(split + 1)]] : [];
  }));
}

export function createSystemdScheduler({ exec = execFileSync, env = process.env, requirePrefix } = {}) {
  const configHome = isAbsolute(env.XDG_CONFIG_HOME ?? '') ? env.XDG_CONFIG_HOME : join(homedir(), '.config');
  const unitDir = join(configHome, 'systemd', 'user');
  const run = args => exec('systemctl', ['--user', ...args], {
    encoding: 'utf8', env, timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const unitOf = name => {
    if (!validUnitName(name) || (requirePrefix && !name.startsWith(requirePrefix))) {
      fail('collector-unit-invalid', 'Use a simple WSL collector service name with the required prefix.');
    }
    return name + '.service';
  };
  function query(name) {
    const unit = unitOf(name), file = join(unitDir, unit);
    let status;
    try {
      status = properties(run(['show', '--property=LoadState,FragmentPath,UnitFileState,ActiveState,ExecMainStatus,DropInPaths', '--', unit]));
    } catch (error) { status = properties(error.stdout); }
    if (!status.LoadState) fail('collector-systemd-unavailable', 'The WSL user service manager is unavailable. Start a WSL login session with systemd enabled.');
    const disk = diskUnit(file);
    if (status.LoadState === 'not-found' && !disk.exists) return { exists: false };
    // A vendor unit, a link, an edited unit or a drop-in can change what systemd actually runs.
    const loaded = status.LoadState === 'loaded' && status.FragmentPath === file;
    const unpublished = status.LoadState === 'not-found' && !status.FragmentPath;
    const owned = !status.DropInPaths && (loaded || unpublished) ? disk.owner : null;
    return {
      exists: true, loaded, enabled: status.UnitFileState === 'enabled',
      actionCommand: owned?.install_dir ?? null, state: status.ActiveState ?? 'unknown',
      lastResult: status.ExecMainStatus === '' ? undefined : status.ExecMainStatus,
    };
  }
  function owned(name) {
    const unit = unitOf(name);
    const current = query(name);
    if (!current.actionCommand) fail('collector-task-foreign', 'The WSL service is missing or does not match a Kordrun-managed unit.');
    if (!current.loaded) {
      run(['daemon-reload']);
      const refreshed = query(name);
      if (!refreshed.loaded || refreshed.actionCommand !== current.actionCommand) {
        fail('collector-task-foreign', 'Systemd could not load the expected Kordrun collector unit.');
      }
    }
    return unit;
  }
  return {
    kind: 'systemd',
    query,
    create(name, config) {
      const unit = unitOf(name), file = join(unitDir, unit);
      const current = query(name);
      const owner = resolve(config.install_dir);
      if (current.exists && current.actionCommand !== owner) {
        fail('collector-task-foreign', 'The WSL service name is already in use.');
      }
      mkdirSync(unitDir, { recursive: true, mode: 0o700 });
      const stage = join(unitDir, '.' + unit + '.' + randomUUID());
      writeFileSync(stage, collectorUnit(config), { flag: 'wx', mode: 0o600 });
      try {
        if (current.exists) renameSync(stage, file);
        else linkSync(stage, file);
      } finally {
        try { unlinkSync(stage); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      run(['daemon-reload']);
      const loaded = query(name);
      if (!loaded.loaded || loaded.actionCommand !== owner) {
        fail('collector-task-foreign', 'Systemd could not load the expected Kordrun collector unit.');
      }
    },
    enable: name => run(['enable', '--', owned(name)]),
    disable: name => run(['disable', '--now', '--', owned(name)]),
    run: name => run(['start', '--', owned(name)]),
    remove(name) {
      const unit = owned(name);
      run(['disable', '--now', '--', unit]);
      unlinkSync(join(unitDir, unit));
      run(['daemon-reload']);
    },
  };
}
