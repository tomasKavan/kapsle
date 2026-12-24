import type {
  ApiId,
  Clock,
  DriverId,
  InstanceKind,
  Logger,
  MessagingHandle,
} from '@kapsle/module-sdk';

import type { LinkDeps } from './link-net.js';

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
export function createDispatcher(
  options: DispatcherOptions,
  deps: LinkDeps = {},
): Promise<Dispatcher> {
  throw new Error(`NotImplemented: createDispatcher ${options.instanceId} ${typeof deps.net}`);
}
