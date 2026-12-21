// Shared by the packaged local reader and private service. Keep dependency-free.
// Allowlist fields first. Scrub recognizable secrets from the remaining untrusted text
// before clipping or paging, so a client cannot reconstruct them across page boundaries.
const RULES = [
  [/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, '[redacted]'],
  [/(?:kordrun-a[kr]1\.[\w.-]+|(?:Bearer|Basic)\s+\S+|(?:gh[pousr]_|github_pat_|sk-)[\w-]{12,})/gi, '[redacted]'],
  [/\b(?:postgres(?:ql)?|https?):\/\/(?!github\.com\/)[^\s"'<>]+/gi, '[redacted-url]'],
  [/["']?\b(?:[\w-]*(?:password|passwd|secret|token|credential|api[_-]?key)|service_url|database_url|host|port|ca_file|credential_dir|sync_dir|app_user|migrator_user|\w+_password_file)\b["']?\s*[:=]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,}]+)/gi, '[redacted]'],
  [/(?:\b[a-z]:[\\/]|\/(?:home|Users|mnt|root)\/)[^\n"']*/gi, '[local-path]'],
];

/** The rule sources, flags and replacements in application order (for the search index fingerprint). */
export const REDACTION_RULE_SOURCES = Object.freeze(RULES.map(([pattern, replacement]) => pattern.source + '/' + pattern.flags + ' -> ' + replacement));

/** Replace recognizable secrets, private URLs and local paths. */
export function redact(value) {
  let text = value;
  for (const [pattern, replacement] of RULES) text = text.replace(pattern, replacement);
  return text;
}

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

/** Advisory document kind and follow-up link for a task-relative path; the path stays authoritative. */
export function documentKind(path) {
  let rest = path, followUp = null;
  const match = /^follow-ups\/(F[0-9]{3,6})\/(.+)$/.exec(path);
  if (match) { followUp = match[1]; rest = match[2]; }
  let kind = 'other';
  if (rest.startsWith('prompts/')) kind = 'prompt';
  else if (rest.startsWith('clarifications/')) kind = 'clarification';
  else if (rest.startsWith('plan/')) kind = 'plan';
  else if (rest.startsWith('decisions/')) kind = 'decision';
  else if (/^agents\/[^/]+-prompt\.md$/.test(rest)) kind = 'agent-prompt';
  else if (/^agents\/[^/]+-result\.md$/.test(rest)) kind = 'agent-result';
  else if (rest.startsWith('reviews/') || rest.startsWith('critiques/')) kind = 'review';
  else if (rest.startsWith('evidence/')) kind = 'verification';
  else if (rest.startsWith('config/')) kind = 'config-provenance';
  else if (rest.startsWith('outcomes/')) kind = 'outcome';
  else if (rest.startsWith('records/')) kind = 'record';
  else if (rest === 'status.md' || rest === 'agents/execution.md') kind = 'view';
  return { kind, followUp };
}
