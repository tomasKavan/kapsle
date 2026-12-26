import type { Method, Value, WireResponse } from '@kapsle/client';
import { z } from 'zod';

import type { WireConnection } from '../wire-connection.js';

const responseSchema = z.custom<WireResponse>(
  (msg) => typeof msg === 'object' && msg !== null && 're' in msg,
);

interface Pending {
  readonly resolve: (response: WireResponse) => void;
  readonly reject: (error: Error) => void;
}

/** A client of the session protocol with no socket (33 §13.1). */
export class FakeWireClient {
  private readonly frames: Value[] = [];
  private readonly pending = new Map<string, Pending>();
  private readonly frameListeners: ((frame: string) => void)[] = [];
  private readonly closeListeners: ((code: number, reason: string) => void)[] = [];
  private end: { code: number; reason: string } | null = null;
  private lastId = 0;
  /** Frames sent while paused; `null` while the client reads. */
  private unread: string[] | null = null;
  private unreadBytes = 0;
  private readonly drainListeners: (() => void)[] = [];

  constructor(host: { acceptConnection(conn: WireConnection): void }) {
    host.acceptConnection({
      send: (frame) => {
        this.arrive(frame);
      },
      bufferedBytes: () => this.unreadBytes,
      onDrain: (cb) => {
        this.drainListeners.push(cb);
      },
      onFrame: (cb) => {
        this.frameListeners.push(cb);
      },
      onClose: (cb) => {
        this.closeListeners.push(cb);
      },
      close: (code, reason) => {
        this.close(code, reason);
      },
    });
  }

  /** Every frame from the server that the client has read, in order. */
  get received(): readonly Value[] {
    return this.frames;
  }

  /** `null` while the connection is open. */
  get closed(): { code: number; reason: string } | null {
    return this.end;
  }

  hello(extra?: Record<string, Value>): void {
    this.send({ ...extra, type: 'hello', v: 1 });
  }

  /** Sends any message as one frame. Dropped once the connection is closed. */
  send(msg: Value): void {
    if (this.end !== null) return;
    const frame = JSON.stringify(msg);
    for (const listener of this.frameListeners) listener(frame);
  }

  /** Sends a request with a fresh id; rejects when the connection closes before its response. */
  request(address: string, op: Method, payload?: Value): Promise<WireResponse> {
    this.lastId += 1;
    const id = `fake-${String(this.lastId)}`;
    const response = new Promise<WireResponse>((resolve, reject) => {
      if (this.end !== null) {
        reject(unanswered(id));
        return;
      }
      this.pending.set(id, { resolve, reject });
      this.send({ id, address, method: op, ...(payload === undefined ? {} : { payload }) });
    });
    // A test that expects the close need not await the request.
    response.catch(() => undefined);
    return response;
  }

  /** Stops reading: what the server sends stays in its buffer. */
  pause(): void {
    this.unread ??= [];
  }

  /** Reads all that waits, then tells the server that its buffer has emptied. */
  resume(): void {
    const waiting = this.unread;
    if (waiting === null) return;
    this.unread = null;
    this.unreadBytes = 0;
    for (const frame of waiting) this.take(frame);
    if (this.end !== null) return;
    for (const listener of this.drainListeners) listener();
  }

  /** Closes the connection; the server's `onClose` follows, as on a socket. */
  close(code = 1000, reason = ''): void {
    if (this.end !== null) return;
    this.end = { code, reason };
    for (const [id, { reject }] of this.pending) reject(unanswered(id));
    this.pending.clear();
    queueMicrotask(() => {
      for (const listener of this.closeListeners) listener(code, reason);
    });
  }

  private arrive(frame: string): void {
    if (this.end !== null) return;
    if (this.unread === null) {
      this.take(frame);
      return;
    }
    this.unread.push(frame);
    this.unreadBytes += Buffer.byteLength(frame);
  }

  private take(frame: string): void {
    if (this.end !== null) return;
    const msg = z.json().parse(JSON.parse(frame));
    this.frames.push(msg);
    const response = responseSchema.safeParse(msg);
    if (!response.success) return;
    this.pending.get(response.data.re)?.resolve(response.data);
    this.pending.delete(response.data.re);
  }
}

function unanswered(id: string): Error {
  return new Error(`connection closed, no response to ${id}`);
}
