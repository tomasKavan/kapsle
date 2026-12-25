import type { LinkSocket, LinkSocketHandlers } from '../link-net.js';

/** A `LinkSocket` whose other end is the test, or another one after `join`. */
export class FakeLinkSocket implements LinkSocket {
  readonly path: string;
  readonly #written: Uint8Array[] = [];
  readonly #unread: Uint8Array[] = [];
  /** Written while blocked, not yet at the other end. */
  readonly #held: Uint8Array[] = [];
  #handlers: LinkSocketHandlers | undefined;
  #other: FakeLinkSocket | undefined;
  #blocked = false;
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

  /** Makes `other` the other end: each gets what the other writes, and its close. */
  join(other: FakeLinkSocket): void {
    this.#other = other;
    other.#other = this;
  }

  /** From now on writes wait: a joined other end gets nothing until `unblock`. */
  block(): void {
    this.#blocked = true;
  }

  /** Lets the waiting writes go, then reports `onDrain`. */
  unblock(): void {
    if (!this.#blocked) return;
    this.#blocked = false;
    for (const chunk of this.#held.splice(0)) this.#send(chunk);
    queueMicrotask(() => {
      if (!this.#closed) this.#handlers?.onDrain?.();
    });
  }

  isBlocked(): boolean {
    return this.#blocked && !this.#closed;
  }

  start(handlers: LinkSocketHandlers): void {
    this.#handlers = handlers;
    for (const chunk of this.#unread.splice(0)) handlers.onData(chunk);
    if (this.#closed) this.#reportClose();
  }

  write(data: Uint8Array): void {
    if (this.#closed) return;
    const chunk = data.slice();
    this.#written.push(chunk);
    if (this.#blocked) this.#held.push(chunk);
    else this.#send(chunk);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#held.length = 0;
    this.#reportClose();
    const other = this.#other;
    if (other !== undefined) {
      queueMicrotask(() => {
        other.drop();
      });
    }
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

  #send(chunk: Uint8Array): void {
    const other = this.#other;
    if (other === undefined) return;
    queueMicrotask(() => {
      other.receive(chunk);
    });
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
