import { SourceUnreachable } from '@kapsle/driver-kit';
import type { BoundEndpoint } from '@kapsle/module-sdk';

/** What a `GET` of a sensor answers (09 §3.3). */
export interface Reading {
  readonly value: number;
  readonly polled: { readonly readAt: Date; readonly stale: boolean };
}

/** The cache of one bound endpoint. Only the scan loop writes it (16 §7). */
export class ScannedEndpoint {
  readonly endpoint: BoundEndpoint<unknown>;
  #reading: Reading | undefined;

  constructor(endpoint: BoundEndpoint<unknown>) {
    this.endpoint = endpoint;
  }

  /** @throws SourceUnreachable before the first good read */
  reading(): Reading {
    if (this.#reading === undefined) throw new SourceUnreachable('not read yet');
    return this.#reading;
  }

  /** Whether the latest read succeeded; `false` before the first one. */
  get fresh(): boolean {
    return this.#reading?.polled.stale === false;
  }

  /** Emits only a change; a new `readAt` alone is none. */
  update(value: number, readAt: Date): void {
    const before = this.#reading;
    this.#reading = { value, polled: { readAt, stale: false } };
    if (before?.value !== value || before.polled.stale) this.endpoint.emit(this.#reading);
  }

  /** The last good value stays, as stale. */
  markStale(): void {
    const before = this.#reading;
    if (before === undefined || before.polled.stale) return;
    this.#reading = { value: before.value, polled: { readAt: before.polled.readAt, stale: true } };
    this.endpoint.emit(this.#reading);
  }
}
