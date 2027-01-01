/**
 * `refused`: the call makes no sense now, e.g. a name of the other DUT; nothing was moved.
 * `dut-silent`: the DUT has power and did not answer over SSH in time.
 */
export type RigErrorKind = 'refused' | 'dut-silent';

/** Why a call of `Rig` failed. */
export class RigError extends Error {
  override readonly name = 'RigError';

  constructor(
    readonly kind: RigErrorKind,
    message: string,
  ) {
    super(message);
  }
}
