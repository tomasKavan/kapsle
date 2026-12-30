import { decode, encode, type ResolvedAddress, type ResolvedBlock } from '@kapsle/hw-definitions';
import type { CalendarClock } from '@kapsle/module-sdk';

import type { ScanCache } from './scan-cache.js';

interface Snapshot {
  /** A coil or a discrete input is one 0 | 1. */
  readonly words: readonly number[];
  readonly readAt: Date;
  readonly failed: boolean;
}

export class DefaultScanCache implements ScanCache {
  readonly #starts: ReadonlyMap<string, number>;
  readonly #calendar: CalendarClock;
  readonly #snapshots = new Map<string, Snapshot>();

  constructor(blocks: readonly ResolvedBlock[], calendar: CalendarClock) {
    this.#starts = new Map(blocks.map((block) => [block.id, block.start]));
    this.#calendar = calendar;
  }

  /** Returns true when a word differs from before, or the block turns from stale to fresh. */
  updateFromScan(block: ResolvedBlock, raw: readonly number[] | readonly boolean[]): boolean {
    const previous = this.#snapshots.get(block.id);
    const words = raw.map(Number);
    this.#snapshots.set(block.id, { words, readAt: this.#calendar.now(), failed: false });
    return (
      previous === undefined ||
      previous.failed ||
      previous.words.length !== words.length ||
      previous.words.some((word, i) => word !== words[i])
    );
  }

  /** Returns true when the block turns from fresh to stale; the last good words stay. */
  markScanFailed(blockId: string): boolean {
    const previous = this.#snapshots.get(blockId);
    if (previous === undefined || previous.failed) return false;
    this.#snapshots.set(blockId, { ...previous, failed: true });
    return true;
  }

  get(addr: ResolvedAddress): number | boolean | undefined {
    const found = this.#locate(addr);
    if (found === undefined) return undefined;
    return decode(addr, found.snapshot.words.slice(found.offset));
  }

  patch(addr: ResolvedAddress, value: number | boolean): void {
    const found = this.#locate(addr);
    if (found === undefined) return;
    const { blockId, snapshot, offset } = found;
    const encoded = encode(addr, value, snapshot.words[offset]);
    if (!encoded.ok) {
      throw new Error(
        `a written value does not fit its address: ${JSON.stringify(encoded.issues)}`,
      );
    }
    const words = [...snapshot.words];
    words.splice(offset, encoded.value.length, ...encoded.value);
    this.#snapshots.set(blockId, { ...snapshot, words });
  }

  polledStatus(blockId: string): { readonly readAt: Date; readonly stale: boolean } {
    const snapshot = this.#snapshots.get(blockId);
    if (snapshot === undefined) return { readAt: new Date(0), stale: true };
    return { readAt: snapshot.readAt, stale: snapshot.failed };
  }

  /** The snapshot holding `addr`; `undefined` for a write-only address or before a good scan. */
  #locate({
    blockId,
    addr,
  }: ResolvedAddress): { blockId: string; snapshot: Snapshot; offset: number } | undefined {
    if (blockId === undefined) return undefined;
    const snapshot = this.#snapshots.get(blockId);
    const start = this.#starts.get(blockId);
    if (snapshot === undefined || start === undefined) return undefined;
    return { blockId, snapshot, offset: addr - start };
  }
}
