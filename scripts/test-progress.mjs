// Preloaded in the Windows ordered run. Only test workers record their own lifetime.
// A start without an exit can mean interruption or a missing diagnostic.
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { isMainThread } from 'node:worker_threads';

function trackFile() {
  if (!isMainThread || !process.env.NODE_TEST_CONTEXT || !process.argv[1]) return;
  const name = new URL(import.meta.url).searchParams.get('dir');
  if (!/^check-[A-Za-z0-9]{6}$/.test(name)) return;
  const root = process.cwd();
  const file = relative(root, process.argv[1]).split(sep).join('/');
  if (!/^(?:tests|tools\/workflow)\/[A-Za-z0-9._-]+\.test\.mjs$/.test(file)) return;
  const dist = join(root, 'dist');
  const dir = join(dist, name);
  const plan = join(dir, 'plan.json');
  const safe = () => lstatSync(dist).isDirectory() && lstatSync(dir).isDirectory() && lstatSync(plan).isFile();
  if (!safe()) return;
  const { files } = JSON.parse(readFileSync(plan, 'utf8'));
  if (!Array.isArray(files)) return;
  const index = files.indexOf(file);
  if (index < 0) return;

  const record = (event, details) => {
    const data = { file, timestamp: new Date().toISOString(), ...details };
    writeFileSync(join(dir, index + '.' + event + '.json'), JSON.stringify(data) + '\n', { flag: 'wx' });
  };
  const start = process.hrtime.bigint();
  record('start');
  process.once('exit', code => {
    try {
      const duration_ms = Number(process.hrtime.bigint() - start) / 1e6;
      if (safe()) record('exit', { duration_ms, code });
    } catch { /* Leave the worker's exit status intact. */ }
  });
}

try { trackFile(); } catch { /* A missing or unwritable plan must not prevent tests from running. */ }
