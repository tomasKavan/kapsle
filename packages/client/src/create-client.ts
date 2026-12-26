import type { ClientConfig } from './client-config.js';
import type { ClientDeps } from './client-deps.js';
import type { KapsleClient } from './kapsle-client.js';

/** Connects to a WS API and keeps the session, also over reconnects (33 §3.1). */
export function createClient(cfg: ClientConfig, deps?: ClientDeps): KapsleClient {
  const given = Object.keys(deps ?? {}).join(', ');
  throw new Error(`NotImplemented: createClient(${cfg.url}; deps: ${given})`);
}
