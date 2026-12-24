import { driverId } from '@kapsle/module-sdk';
import type {
  ApiId,
  Clock,
  DriverId,
  InstanceKind,
  Logger,
  MessagingHandle,
} from '@kapsle/module-sdk';

import { createLinkClient } from './link-client.js';
import { createLinkListener } from './link-listener.js';
import type { LinkDeps } from './link-net.js';
import { linkSocketPath } from './link-socket-path.js';
import { createRequestServer } from './request-server.js';

/** Options of `createDispatcher`. */
export interface DispatcherOptions {
  readonly instanceId: DriverId | ApiId;
  /** A `driver` listens on its own socket, with or without dependents (05 §11). */
  readonly instanceType: InstanceKind;
  /** Holds the sockets, see `linkSocketPath`. */
  readonly runtimeDir: string;
  /** The drivers this instance connects to (05 §9). */
  readonly links: readonly DriverId[];
  /** Times the deadlines and the retries. */
  readonly clock: Clock;
  readonly log: Logger;
}

/** The messaging of one instance. */
export interface Dispatcher {
  /** What the module gets as `ctx.messaging` (05 §10). */
  readonly messaging: MessagingHandle;
  /** Stops listening and closes every link. */
  close(): Promise<void>;
}

/**
 * Binds the socket of a driver and starts to connect the links (05 §11). Resolves once the socket
 * listens; it does not wait for the links to come up.
 */
export async function createDispatcher(
  options: DispatcherOptions,
  deps: LinkDeps = {},
): Promise<Dispatcher> {
  const { instanceId, instanceType, runtimeDir, clock, log } = options;
  // An api is never dialled, so nothing reaches its server and its `emit` reaches nobody (05 §4).
  const id = driverId(instanceId);
  const server = createRequestServer({ instanceId: id, clock, log });
  const listener =
    instanceType === 'driver'
      ? await createLinkListener(
          { path: linkSocketPath(runtimeDir, id), log, accept: (peer) => server.accept(peer) },
          deps,
        )
      : undefined;
  const client = createLinkClient(options, deps);

  return {
    messaging: {
      get: client.get,
      set: client.set,
      call: client.call,
      introspect: client.introspect,
      subscribe: client.subscribe,
      unsubscribe: client.unsubscribe,
      listSubscriptions: client.listSubscriptions,
      links: client.links,
      onLink: client.onLink,
      onRequest: server.onRequest,
      onSubscribe: server.onSubscribe,
      emit: server.emit,
      reportProgress: server.reportProgress,
    },
    async close() {
      client.close();
      // The links first, so nothing that ends below is still sent.
      await listener?.close();
      server.close();
    },
  };
}
