/** One `owserver` property of a chip, bound as a device of its own (16 §4). */
export interface ChipFeature {
  /** A `device` plugin, `<namespace>.<name>`. */
  readonly kind: string;
  /** The `owserver` property; no two features of a chip have the same. */
  readonly attribute: string;
  /** Off unless a device turns it on; `false` when not written. */
  readonly disabled: boolean;
}
