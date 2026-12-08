// Compatibility matrix between the CLI, the plugin artifact, the collector and the audit store.
// COMPAT is copied into every kordrun-release.json; checkCompatibility is pure (no I/O, no clock).

export const COMPAT = Object.freeze({
  management_schema: 1,
  plugin_artifact_schema: 2,
  collector_install_schema: 1,
  collector_protocol: 1,
  collector_service: 'kordrun-agent-audit',
  audit_layouts: Object.freeze([1]),
  node_min: 22,
});

export const COMPAT_REASONS = Object.freeze(['node-unsupported', 'management-schema-unsupported', 'incompatible-audit-layout', 'audit-store-unresolved',
  'collector-install-schema-unsupported']);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = value => Number.isInteger(value) && value >= 0;
// Values echoed in messages must look like small numbers or tokens; anything else is shown as <invalid>.
const shown = value => (isCount(value) ? String(value) : typeof value === 'string' && /^[A-Za-z0-9._+-]{1,40}$/.test(value) ? value : '<invalid>');

function nodeMajor(version) {
  if (typeof version !== 'string') return null;
  const match = /^v?(\d{1,4})\.\d{1,6}\.\d{1,6}(?:[-+].*)?$/.exec(version);
  return match ? Number(match[1]) : null;
}

/**
 * checkCompatibility({ candidate, state, store, collectorInstall, nodeVersion }) -> { ok, refusals }
 * - candidate: the target release's `compat` object (from its manifest).
 * - state: the parsed installation.json or null (only `management_schema` is read).
 * - store: { layout_version: number|null, error_code: string|null } for the resolved audit store, or null/undefined when not resolved.
 * - collectorInstall: { schema: number|null } for an existing collector install.json, or null.
 * - nodeVersion: the Node version string, for example process.version.
 * Refusals: [{ component: 'compat', reason, message }]. An empty list means compatible.
 */
export function checkCompatibility({ candidate, state = null, store = null, collectorInstall = null, nodeVersion } = {}) {
  const refusals = [];
  const refuse = (reason, message) => refusals.push({ component: 'compat', reason, message });
  const target = isPlainObject(candidate) ? candidate : {};

  const required = isCount(target.node_min) ? Math.max(target.node_min, COMPAT.node_min) : COMPAT.node_min;
  const major = nodeMajor(nodeVersion);
  if (major === null || major < required) {
    refuse('node-unsupported', 'Node ' + shown(nodeVersion) + ' is not supported; the release needs Node ' + required + ' or newer. Nothing changed.');
  }

  if (!isPlainObject(candidate) || target.management_schema !== COMPAT.management_schema) {
    refuse('management-schema-unsupported', 'The release declares management schema ' + shown(target.management_schema) + ', but this CLI supports only schema '
      + COMPAT.management_schema + '. Nothing changed.');
  }
  if (state !== null && state !== undefined) {
    const schema = isPlainObject(state) ? state.management_schema : undefined;
    if (schema !== COMPAT.management_schema || (isCount(target.management_schema) && schema !== target.management_schema)) {
      refuse('management-schema-unsupported', 'The installation state uses management schema ' + shown(schema) + ', which this CLI or the release does not support. Nothing changed.');
    }
  }

  if (isPlainObject(store)) {
    if (store.error_code !== null && store.error_code !== undefined) {
      refuse('audit-store-unresolved', 'The audit store could not be resolved (' + shown(store.error_code) + '). Resolve it first; nothing changed.');
    } else if (store.layout_version !== null && store.layout_version !== undefined) {
      const layouts = Array.isArray(target.audit_layouts) ? target.audit_layouts.filter(isCount) : [];
      if (!layouts.includes(store.layout_version)) {
        refuse('incompatible-audit-layout', 'The audit store has layout ' + shown(store.layout_version) + ', but the release supports layouts '
          + (layouts.length ? layouts.join(', ') : '<none>') + '. Nothing changed.');
      }
    }
  }

  if (isPlainObject(collectorInstall) && collectorInstall.schema !== null && collectorInstall.schema !== undefined) {
    const supported = isCount(target.collector_install_schema) ? target.collector_install_schema : COMPAT.collector_install_schema;
    if (collectorInstall.schema !== supported) {
      refuse('collector-install-schema-unsupported', 'The collector install.json uses schema ' + shown(collectorInstall.schema) + ', but the release supports schema '
        + supported + '. Nothing changed.');
    }
  }

  return { ok: refusals.length === 0, refusals };
}
