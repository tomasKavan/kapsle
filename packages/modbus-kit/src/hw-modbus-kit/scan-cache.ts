import type { ResolvedAddress } from '@kapsle/hw-definitions';

/** The last words each block of a unit was read as (12 §9). */
export interface ScanCache {
  /** The decoded value; `undefined` until the block's first successful scan. */
  get(addr: ResolvedAddress): number | boolean | undefined;
  /** The `polled` member of a reading on this block (12 §5). */
  polledStatus(blockId: string): { readonly readAt: Date; readonly stale: boolean };
  /** A successful `SET` shows at once; the next scan confirms it. */
  patch(addr: ResolvedAddress, value: number | boolean): void;
}
