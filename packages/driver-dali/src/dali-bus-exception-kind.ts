/** Why a controller refused or could not complete a transmission (18 §3). */
export const DALI_BUS_EXCEPTION_KINDS = [
  'bus-collision-unresolved',
  'buffer-full',
  'controller-error',
] as const;

/** The `domain-error` vocabulary of `DaliController.send`. */
export type DaliBusExceptionKind = (typeof DALI_BUS_EXCEPTION_KINDS)[number];
