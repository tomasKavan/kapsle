import type { WireEvent } from '@kapsle/client';
import { millis, type Clock } from '@kapsle/module-sdk';

import type { WireConnection } from './wire-connection.js';

/** 33 §11 */
const DEFAULT_HIGH_WATER_BYTES = 2 ** 20;
const DEFAULT_STALL_MS = 30_000;

export interface OutboxOptions {
  readonly highWaterBytes?: number | undefined;
  readonly stallMs?: number | undefined;
  readonly clock: Clock;
  /** The buffer stayed above the mark for `stallMs`. */
  readonly stalled: () => void;
}

/** What one connection writes to its socket, and the events that wait for it (33 §6.3). */
export class Outbox {
  private readonly highWaterBytes: number;
  private readonly stallMs: number;
  /** One frame per address; a newer one replaces it. */
  private readonly waiting = new Map<string, string>();
  /** Runs while the buffer is above the mark. */
  private stall: AbortController | undefined;
  private stopped = false;

  constructor(
    private readonly conn: WireConnection,
    private readonly options: OutboxOptions,
  ) {
    this.highWaterBytes = options.highWaterBytes ?? DEFAULT_HIGH_WATER_BYTES;
    this.stallMs = options.stallMs ?? DEFAULT_STALL_MS;
    conn.onDrain?.(() => {
      this.disarm();
      this.flush();
    });
  }

  /** A response or a control message: written at once, never replaced. */
  write(msg: object): void {
    if (!this.stopped) this.send(JSON.stringify(msg));
  }

  /** An event: written while the buffer is under the mark, else it waits. */
  push(event: WireEvent): void {
    if (this.stopped) return;
    this.waiting.set(event.address, JSON.stringify(event));
    this.flush();
  }

  stop(): void {
    this.stopped = true;
    this.waiting.clear();
    this.disarm();
  }

  private isAbove(): boolean {
    return (this.conn.bufferedBytes?.() ?? 0) >= this.highWaterBytes;
  }

  private flush(): void {
    for (const [address, frame] of this.waiting) {
      if (this.stopped || this.isAbove()) return;
      this.waiting.delete(address);
      this.send(frame);
    }
  }

  private send(frame: string): void {
    // the buffer may have fallen under the mark without emptying: a later rise starts anew
    if (!this.isAbove()) this.disarm();
    this.conn.send(frame);
    if (this.isAbove()) this.arm();
  }

  private arm(): void {
    if (this.stall !== undefined) return;
    const stall = new AbortController();
    this.stall = stall;
    this.options.clock.sleep(millis(this.stallMs), stall.signal).then(
      () => {
        this.stall = undefined;
        if (this.isAbove()) this.options.stalled();
      },
      // aborted: the buffer drained, or the connection ended
      () => undefined,
    );
  }

  private disarm(): void {
    this.stall?.abort();
    this.stall = undefined;
  }
}
