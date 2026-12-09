import { readFileSync, readdirSync, existsSync } from 'node:fs'; import { join } from 'node:path';
const [proj, sid] = process.argv.slice(2);
const files = [join(proj, sid + '.jsonl')]; const sub = join(proj, sid, 'subagents');
if (existsSync(sub)) for (const f of readdirSync(sub)) if (f.endsWith('.jsonl')) files.push(join(sub, f));
const cats = { gradle: /gradlew/, adb: /\badb(\.exe)?\b/, verify_run: /verify run/, ci_wait: /ci wait|ci-readiness|gh (pr checks|run (list|view|watch))|check-runs/ };
const out = {}; for (const k of Object.keys(cats)) out[k] = { calls: 0, seconds: 0 };
for (const f of files) {
  const uses = new Map();
  for (const line of readFileSync(f, 'utf8').split('\n')) { if (!line) continue; let j; try { j = JSON.parse(line); } catch { continue; }
    const t = Date.parse(j.timestamp ?? ''); for (const c of j.message?.content ?? []) {
      if (c?.type === 'tool_use' && (c.name === 'Bash' || c.name === 'PowerShell')) uses.set(c.id, { t, cmd: String(c.input?.command ?? '') });
      if (c?.type === 'tool_result' && uses.has(c.tool_use_id)) { const u = uses.get(c.tool_use_id); const d = (t - u.t) / 1000; if (!Number.isFinite(d)) { (out.untimed ??= 0); out.untimed++; continue; }
        for (const [k, re] of Object.entries(cats)) if (re.test(u.cmd)) { out[k].calls++; out[k].seconds += d; (out[k].first ??= u.t); out[k].last = t; break; } } } }
}
for (const k of Object.keys(cats)) out[k].seconds = Math.round(out[k].seconds);
for (const k of Object.keys(cats)) { if (out[k].first) { out[k].first = new Date(out[k].first).toISOString(); out[k].last = new Date(out[k].last).toISOString(); } } console.log(JSON.stringify(out));
