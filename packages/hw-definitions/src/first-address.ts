import type { ResolvedAddress } from './resolved-address.js';

/** The address of a feature's first channel, as written, with the space that names it (38 §3.4). */
export interface FirstAddress extends Pick<
  ResolvedAddress,
  'space' | 'addr' | 'encoding' | 'bitOffset'
> {
  /** In registers, coils or inputs; not used by a `bool` in a register. */
  readonly stride?: number;
  /** In bits; used only by a `bool` in a register. */
  readonly bitStride?: number;
}
