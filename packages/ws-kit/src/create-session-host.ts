import { millis, systemCalendar } from '@kapsle/module-sdk';

import { createApiAddresses } from './api-addresses.js';
import { attachContexts } from './attach-contexts.js';
import { Connection } from './connection.js';
import { ContextRegistry } from './context-registry.js';
import { DEFAULT_LIMITS } from './default-limits.js';
import { createGate } from './gate.js';
import { createUploads, type Uploads } from './create-uploads.js';
import type { HostedExtension } from './hosted-extension.js';
import { RequestsInFlight } from './requests-in-flight.js';
import type { SessionHostOptions } from './session-host-options.js';
import type { SessionHost } from './session-host.js';
import { settleWithin } from './settle-within.js';
import { SubscriptionHub } from './subscription-hub.js';
import type { WsExtension } from './ws-extension.js';

/** Our choice: an api has 3 s for its whole `stop` (02 §8), so a hanging one gets less. */
const STOP_DEADLINE_MS = millis(2000);

/** Calls every `stop()`; a failed one is logged and does not keep the others from it (33 §7). */
async function stopExtensions({ extensions, clock, log }: SessionHostOptions): Promise<void> {
  const stop = async ({ id, extension }: HostedExtension): Promise<void> => {
    try {
      await extension.stop?.();
    } catch (error) {
      log.error('stop failed', error, { extension: id });
    }
  };
  await settleWithin(clock, STOP_DEADLINE_MS, Promise.all(extensions.map(stop)), () => {
    log.warn('an extension did not stop in time');
  });
}

/** The session host of an api, and the uploads its listener receives the bytes of. */
export interface Host {
  readonly sessions: SessionHost;
  readonly uploads: Uploads | undefined;
}

/**
 * Builds the session host of an api, at its start.
 *
 * @throws Error when two extensions claim one control type, an id is in the list twice, or an
 *   address of an extension is outside its prefix or overlaps another (33 §7)
 */
export function createSessionHost(options: SessionHostOptions): SessionHost {
  return createHost(options).sessions;
}

/** {@link createSessionHost}, with the uploads. */
export function createHost(options: SessionHostOptions): Host {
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
  const addresses = createApiAddresses(extensions);
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const { apiId, calendar = systemCalendar } = options;
  const uploads =
    options.upload === undefined
      ? undefined
      : createUploads(options.upload, { apiId, clock, calendar, log });
  // after the checks above: it subscribes at once, and a failed start leaves nothing behind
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
  let detach: (() => void) | undefined;
  if (options.contexts instanceof ContextRegistry) {
    detach = attachContexts(options.contexts, gate, hub, messaging);
  } else gate.watch(hub);
  const connections = new Set<Connection>();
  const requests = new RequestsInFlight(clock);
  const shared = {
    requests,
    gate,
    hub,
    options,
    owners,
    addresses,
    limits,
    uploads,
    ended: (connection: Connection) => {
      connections.delete(connection);
    },
  };
  let stopping: Promise<void> | undefined;

  const sessions: SessionHost = {
    acceptConnection(conn, upgrade = { ip: '', headers: {} }) {
      if (stopping !== undefined || requests.draining) conn.close(1001);
      else connections.add(new Connection(conn, upgrade, shared));
    },
    drain() {
      // first, so nothing an `onClose` causes is taken as a new request
      const drained = requests.drain();
      for (const connection of connections) connection.closeUnlessOpen(1001);
      return drained;
    },
    stop() {
      if (stopping !== undefined) return stopping;
      for (const connection of connections) connection.close(1001);
      gate.stop();
      detach?.();
      stopping = Promise.all([stopExtensions(options), uploads?.stop()]).then(() => undefined);
      return stopping;
    },
  };
  return { sessions, uploads };
}
