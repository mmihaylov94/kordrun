// Dependency-free: the review redaction, moved verbatim from review.mjs (output identical). Used by the review API, the record
// view and the search text pipeline (inside the preparation worker). The rule sources feed the search index fingerprint.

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
