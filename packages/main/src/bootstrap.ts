import type { CalendarClock, Clock, Value } from '@kapsle/module-sdk';

import type { LinkDeps } from './link-net.js';

/** The bootstrap's end of the channel to its runner. */
export interface BootstrapPort {
  postMessage(msg: Value): void;
  onMessage(cb: (msg: Value) => void): void;
}

/** What the bootstrap needs from outside; the defaults are the real ones. */
export interface BootstrapDeps extends LinkDeps {
  readonly clock?: Clock;
  readonly calendar?: CalendarClock;
  /** Awaited before each call of the instance; how a fake hangs one. */
  readonly before?: (method: 'configure' | 'start' | 'drain' | 'stop') => Promise<void>;
}

/** A running bootstrap. */
export interface Bootstrap {
  /** Closes the links, as the end of the thread or process would. */
  close(): Promise<void>;
}

/**
 * The instance's side of a `Runner` (02 §8): resolves the module, wires `ctx` (05 §10) and calls the
 * instance as the messages say.
 */
export function runBootstrap(port: BootstrapPort, deps: BootstrapDeps = {}): Bootstrap {
  throw new Error(`NotImplemented: runBootstrap(${typeof port}, ${typeof deps})`);
}
