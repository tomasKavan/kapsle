import type { KapsleClient, LocalizedText, Semantics } from '@kapsle/client';
import type { DriverId } from '@kapsle/module-sdk';

import { notImplemented } from '../not-implemented.js';

/** One object a ref may name, as `$refs` answers it (09 §3.13). */
export interface RefChoice {
  readonly id: string | number;
  readonly label: LocalizedText;
  /** Where the object sits: `Ground / Hall`. */
  readonly path?: string;
}

/** What came of asking `$refs`. */
export type RefAnswer =
  | { readonly ok: true; readonly choices: readonly RefChoice[] }
  | { readonly ok: false; readonly reason: LocalizedText };

/** The choices of the refs of one form. */
export interface RefSource {
  /** Asks the driver once for the same type and filter. It never rejects. */
  choices(ref: NonNullable<Semantics['ref']>): Promise<RefAnswer>;
}

/**
 * The choices as the driver lists them.
 *
 * @param driverId `undefined`: no driver knows the refs, so nothing is asked and each answer fails
 */
export function createRefSource(
  client: Pick<KapsleClient, 'call'>,
  driverId: DriverId | undefined,
): RefSource {
  return notImplemented('createRefSource', client, driverId);
}
