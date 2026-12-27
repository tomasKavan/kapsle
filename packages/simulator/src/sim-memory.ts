/**
 * The first values of a unit without a map, by address (simulator/01 §1.1). A space left out is one
 * the unit does not have.
 */
export interface SimMemory {
  readonly coils?: Readonly<Record<number, boolean>>;
  readonly discreteInputs?: Readonly<Record<number, boolean>>;
  /** Values 0…65535. */
  readonly holdingRegisters?: Readonly<Record<number, number>>;
  /** Values 0…65535. */
  readonly inputRegisters?: Readonly<Record<number, number>>;
}
