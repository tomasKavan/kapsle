import type { LinkSocket, LinkSocketHandlers } from '../link-net.js';

/** A `LinkSocket` whose other end is the test. */
export class FakeLinkSocket implements LinkSocket {
  readonly path: string;
  readonly #written: Uint8Array[] = [];
  readonly #unread: Uint8Array[] = [];
  #handlers: LinkSocketHandlers | undefined;
  #closed = false;
  #error: string | undefined;

  constructor(path: string) {
    this.path = path;
  }

  /** Every `write` of the code under test, in order. */
  get written(): readonly Uint8Array[] {
    return this.#written;
  }

  /** Whether either end has closed the connection. */
  get closed(): boolean {
    return this.#closed;
  }

  start(handlers: LinkSocketHandlers): void {
    this.#handlers = handlers;
    for (const chunk of this.#unread.splice(0)) handlers.onData(chunk);
    if (this.#closed) this.#reportClose();
  }

  write(data: Uint8Array): void {
    if (!this.#closed) this.#written.push(data.slice());
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#reportClose();
  }

  /** The other end sends `chunk`. */
  receive(chunk: Uint8Array): void {
    if (this.#closed) return;
    if (this.#handlers === undefined) this.#unread.push(chunk);
    else this.#handlers.onData(chunk);
  }

  /** The other end closes the connection; with `error`, the connection breaks. */
  drop(error?: string): void {
    if (!this.#closed) this.#error = error;
    this.close();
  }

  // A real socket never reports its close from inside the call that caused it.
  #reportClose(): void {
    const handlers = this.#handlers;
    if (handlers !== undefined) {
      queueMicrotask(() => {
        handlers.onClose(this.#error);
      });
    }
  }
}
