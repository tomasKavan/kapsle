import type { Limits } from '@kapsle/client';

import { Connection } from './connection.js';
import type { SessionHostOptions } from './session-host-options.js';
import type { SessionHost } from './session-host.js';
import type { WsExtension } from './ws-extension.js';

/** 33 §11 */
const DEFAULT_LIMITS: Limits = {
  maxMessageBytes: 2 ** 20,
  maxSubscriptions: 10_000,
  defaultTimeoutMs: 5_000,
  maxTimeoutMs: 600_000,
};

/**
 * Builds the session host of an api, at its start.
 *
 * @throws Error when two extensions claim one control type (33 §7)
 */
export function createSessionHost(options: SessionHostOptions): SessionHost {
  const owners = new Map<string, WsExtension>();
  for (const { id, extension } of options.extensions) {
    for (const type of extension.messageTypes ?? []) {
      if (owners.has(type)) {
        throw new Error(`extension '${id}' claims the control type '${type}' of another one`);
      }
      owners.set(type, extension);
    }
  }

  const connections = new Set<Connection>();
  const shared = {
    options,
    owners,
    limits: { ...DEFAULT_LIMITS, ...options.limits },
    ended: (connection: Connection) => {
      connections.delete(connection);
    },
  };
  let stopped = false;

  return {
    acceptConnection(conn, upgrade = { ip: '', headers: {} }) {
      if (stopped) conn.close(1001);
      else connections.add(new Connection(conn, upgrade, shared));
    },
    stop() {
      stopped = true;
      for (const connection of connections) connection.close(1001);
      return Promise.resolve();
    },
  };
}
