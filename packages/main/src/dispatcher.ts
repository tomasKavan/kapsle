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
 * A `Dispatcher` whose links can go and come back, while `messaging` and all the module gave it
 * stay (05 §12).
 */
export interface SuspendableDispatcher extends Dispatcher {
  /** Stops listening and closes every link, until `resume`. */
  suspend(): Promise<void>;
  /** Listens and connects again. Does nothing when not suspended. */
  resume(): Promise<void>;
  /** Replaces the links of `options.links` for a reload; a kept one stays as it is (05 §10). */
  setLinks(links: readonly DriverId[]): void;
  /** The whole list of links that `links()` reports as `private` (05 §4). */
  setPrivateLinks(drivers: readonly DriverId[]): void;
}

/**
 * Binds the socket of a driver and starts to connect the links (05 §11). Resolves once the socket
 * listens; it does not wait for the links to come up.
 */
export function createDispatcher(
  options: DispatcherOptions,
  deps: LinkDeps = {},
): Promise<Dispatcher> {
  return createSuspendableDispatcher(options, deps);
}

/** As `createDispatcher`, for the bootstrap of an instance. */
export async function createSuspendableDispatcher(
  options: DispatcherOptions,
  deps: LinkDeps = {},
): Promise<SuspendableDispatcher> {
  const { instanceId, instanceType, runtimeDir, clock, log } = options;
  // An api is never dialled, so nothing reaches its server and its `emit` reaches nobody (05 §4).
  const id = driverId(instanceId);
  const server = createRequestServer({ instanceId: id, clock, log });
  const listen = async () =>
    instanceType === 'driver'
      ? await createLinkListener(
          { path: linkSocketPath(runtimeDir, id), log, accept: (peer) => server.accept(peer) },
          deps,
        )
      : undefined;
  let listener = await listen();
  const client = createLinkClient(options, deps);

  return {
    messaging: {
      get: client.get,
      set: client.set,
      call: client.call,
      withClient: client.withClient,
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
    async suspend() {
      client.disconnect();
      await listener?.close();
      listener = undefined;
    },
    async resume() {
      listener ??= await listen();
      client.connect();
    },
    setLinks(next) {
      client.setLinks(next);
    },
    setPrivateLinks(drivers) {
      client.setPrivateLinks(drivers);
    },
  };
}
