// Dependency-free: the allowlisted, redacted record event view, moved verbatim from review.mjs (output identical), plus the
// text that the search index derives from that same view for the record source.
import { redact } from './redact.mjs';

const sha = /^[a-f0-9]{40}$/i;
/** Per-field clip and the number of open items kept by eventView (part of the search index fingerprint). */
export const RECORD_CLIP_CHARS = 1000;
export const RECORD_OPEN_ITEMS = 20;
const excerpt = value => typeof value === 'string' ? redact(value).slice(0, 1000) : null;
export const RECORD_FIELDS = Object.freeze(['state', 'stage', 'next_action', 'summary', 'outcome', 'action', 'follow_up_id',
  'role', 'worker_id', 'dispatch_id', 'status', 'result_path', 'evidence_path', 'prompt_path', 'model', 'effort', 'reason']);

export function eventView({ event, ...record }) {
  const view = {};
  for (const key of RECORD_FIELDS) if (typeof event[key] === 'string') view[key] = excerpt(event[key]);
  if (Array.isArray(event.open_items)) {
    view.open_items = event.open_items.slice(0, 20).map(excerpt);
    view.remaining_items = Math.max(0, event.open_items.length - view.open_items.length);
  }
  if (typeof event.head_sha === 'string' && sha.test(event.head_sha)) view.head_sha = event.head_sha.toLowerCase();
  if (typeof event.pr_url === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(event.pr_url)) view.pr_url = event.pr_url;
  return { ...record, event: view };
}

/** Record event types that the search index covers. */
export const SEARCH_RECORD_TYPES = Object.freeze(['delivery', 'outcome', 'follow-up', 'checkpoint']);

/**
 * The searchable text of a record: the values of an eventView(...).event projection joined by newlines, in RECORD_FIELDS
 * order, then open_items, head_sha and pr_url. Field names are not included; null values are left out.
 */
export function recordSearchText(view) {
  const values = [];
  for (const key of RECORD_FIELDS) if (typeof view?.[key] === 'string') values.push(view[key]);
  if (Array.isArray(view?.open_items)) for (const item of view.open_items) if (typeof item === 'string') values.push(item);
  if (typeof view?.head_sha === 'string') values.push(view.head_sha);
  if (typeof view?.pr_url === 'string') values.push(view.pr_url);
  return values.join('\n');
}
