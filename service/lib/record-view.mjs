import { RECORD_FIELDS } from '../../tools/cli/audit-view.mjs';
export { RECORD_FIELDS, RECORD_CLIP_CHARS, RECORD_OPEN_ITEMS, eventView } from '../../tools/cli/audit-view.mjs';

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
