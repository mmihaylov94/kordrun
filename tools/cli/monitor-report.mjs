// Only the CLI viewer may observe the matching machine-local sync store.
import { createMonitor as createCore } from './monitor-core.mjs';
import { localStatus } from './monitor-local.mjs';

export function createMonitor({ project, repo, call, env }) {
  return createCore({ project, repo, call, localStatus: task => localStatus({ ...task, env }) });
}
