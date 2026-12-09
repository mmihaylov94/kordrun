// usage: node analyze.mjs <label> <transcript-project-dir> <session-id>
// Sums per-message usage from the main transcript and every subagent transcript (deduplicated by message id),
// and reads the stream-json result event. Reports only observed values.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const [label, projDir, sid] = process.argv.slice(2);
const S = '<scratch>';
const files = [join(projDir, sid + '.jsonl')];
const subDir = join(projDir, sid, 'subagents');
if (existsSync(subDir)) for (const f of readdirSync(subDir)) if (f.endsWith('.jsonl')) files.push(join(subDir, f));
const totals = {}; const seen = new Set(); let first = null, last = null; const perFile = [];
const tools = {}; let agentCalls = 0;
for (const f of files) {
  const t = { input: 0, output: 0, cache_read: 0, cache_write: 0, messages: 0 };
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line) continue; let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.timestamp) { const ms = Date.parse(j.timestamp); if (!first || ms < first) first = ms; if (!last || ms > last) last = ms; }
    const m = j.message; if (j.type !== 'assistant' || !m?.usage) continue;
    const key = (m.id ?? '') + ':' + (j.requestId ?? '');
    if (f === files[0]) for (const c of m.content ?? []) if (c.type === 'tool_use') { tools[c.name] = (tools[c.name] ?? 0) + 1; if (c.name === 'Agent') agentCalls++; }
    if (seen.has(key)) continue; seen.add(key);
    const u = m.usage; const model = m.model ?? 'unknown';
    t.input += u.input_tokens ?? 0; t.output += u.output_tokens ?? 0; t.cache_read += u.cache_read_input_tokens ?? 0; t.cache_write += u.cache_creation_input_tokens ?? 0; t.messages++;
    const mt = (totals[model] ??= { input: 0, output: 0, cache_read: 0, cache_write: 0, messages: 0 });
    mt.input += u.input_tokens ?? 0; mt.output += u.output_tokens ?? 0; mt.cache_read += u.cache_read_input_tokens ?? 0; mt.cache_write += u.cache_creation_input_tokens ?? 0; mt.messages++;
  }
  perFile.push({ file: f.replace(projDir, '<proj>'), ...t });
}
let result = null;
const stream = join(S, label, 'stream.jsonl');
if (existsSync(stream)) for (const line of readFileSync(stream, 'utf8').split('\n')) { if (!line) continue; try { const j = JSON.parse(line); if (j.type === 'result') result = j; } catch {} }
const sum = Object.values(totals).reduce((a, b) => ({ input: a.input + b.input, output: a.output + b.output, cache_read: a.cache_read + b.cache_read, cache_write: a.cache_write + b.cache_write, messages: a.messages + b.messages }), { input: 0, output: 0, cache_read: 0, cache_write: 0, messages: 0 });
console.log(JSON.stringify({ label, session_id: sid, transcript_files: files.length, transcript_span_s: first && last ? Math.round((last - first) / 1000) : null,
  tokens_all_transcripts: sum, by_model: totals, coordinator_tool_calls: Object.values(tools).reduce((a, b) => a + b, 0), coordinator_tools: tools, agent_calls: agentCalls,
  result_event: result && { subtype: result.subtype, is_error: result.is_error, duration_ms: result.duration_ms, duration_api_ms: result.duration_api_ms, num_turns: result.num_turns, total_cost_usd: result.total_cost_usd, usage: result.usage, modelUsage: result.modelUsage },
  per_file: perFile }, null, 2));
