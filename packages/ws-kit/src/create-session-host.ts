import { Connection } from './connection.js';
import { DEFAULT_LIMITS } from './default-limits.js';
import { createGate } from './gate.js';
import type { SessionHostOptions } from './session-host-options.js';
import type { SessionHost } from './session-host.js';
import { SubscriptionHub } from './subscription-hub.js';
import type { WsExtension } from './ws-extension.js';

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

  const { messaging, clock, log, extensions } = options;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  // after the check above: it subscribes at once, and a failed start leaves nothing behind
  const gate = createGate({ messaging, log });
  const hub = new SubscriptionHub({
    gate,
    messaging,
    clock,
    log,
    extensions,
    maxSubscriptions: limits.maxSubscriptions,
    defaultTimeoutMs: limits.defaultTimeoutMs,
  });
  gate.watch(hub);
  const connections = new Set<Connection>();
  const shared = {
    gate,
    hub,
    options,
    owners,
    limits,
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
      gate.stop();
      return Promise.resolve();
    },
  };
}
