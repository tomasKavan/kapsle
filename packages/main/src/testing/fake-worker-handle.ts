import { MessageChannel, type MessagePort } from 'node:worker_threads';
import type { CalendarClock, Clock, Value } from '@kapsle/module-sdk';

import { runBootstrap, type Bootstrap } from '../bootstrap.js';
import type { LinkDeps } from '../link-net.js';
import type { WorkerHandle } from '../worker-handle.js';

/** What the bootstrap inside a `FakeWorkerHandle` gets. */
export interface FakeWorkerHandleOptions extends LinkDeps {
  readonly clock?: Clock;
  readonly calendar?: CalendarClock;
}

/** A `WorkerHandle` that runs the real bootstrap in this thread, over a `MessageChannel` (02 §10.9). */
export class FakeWorkerHandle implements WorkerHandle {
  readonly #port: MessagePort;
  readonly #bootstrap: Bootstrap;
  readonly #hung = new Set<string>();
  readonly #sent: Value[] = [];
  readonly #errorListeners: ((e: Error) => void)[] = [];
  readonly #exitListeners: ((code: number) => void)[] = [];
  #terminated = false;
  #exited = false;

  constructor(options: FakeWorkerHandleOptions = {}) {
    const { port1, port2 } = new MessageChannel();
    this.#port = port1;
    this.#bootstrap = runBootstrap(
      {
        postMessage: (msg) => {
          port2.postMessage(msg);
        },
        onMessage: (cb) => {
          port2.on('message', cb);
        },
      },
      {
        ...options,
        before: (method) =>
          this.#hung.has(method) ? new Promise<never>(() => undefined) : Promise.resolve(),
      },
    );
  }

  /** Every message the runner posted. */
  get sent(): readonly Value[] {
    return this.#sent;
  }

  /** Whether `terminate` was called. */
  get terminated(): boolean {
    return this.#terminated;
  }

  /** `method` never answers from now on. */
  hang(method: 'configure' | 'start' | 'drain' | 'stop'): void {
    this.#hung.add(method);
  }

  /** Dies on its own: `error`, then `exit`. */
  crash(error: Error = new Error('crashed')): void {
    if (this.#exited) return;
    for (const listener of this.#errorListeners) listener(error);
    void this.#end();
  }

  postMessage(msg: Value): void {
    this.#sent.push(msg);
    this.#port.postMessage(msg);
  }

  onMessage(cb: (msg: Value) => void): void {
    this.#port.on('message', cb);
  }

  onError(cb: (e: Error) => void): void {
    this.#errorListeners.push(cb);
  }

  onExit(cb: (code: number) => void): void {
    this.#exitListeners.push(cb);
  }

  async terminate(): Promise<void> {
    this.#terminated = true;
    await this.#end();
  }

  /** Once: closes the links and reports `exit` with code 1, as a terminated `Worker` does. */
  async #end(): Promise<void> {
    if (this.#exited) return;
    this.#exited = true;
    this.#port.close();
    await this.#bootstrap.close();
    for (const listener of this.#exitListeners) listener(1);
  }
}
