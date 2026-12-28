import { Values, type ValueType } from '@kapsle/module-sdk';

/** What `discoverNextDevice` answers (18 §11). */
export type DiscoverResult =
  /** `randomAddress` has 24 bits and tells two found devices apart. */
  | { readonly outcome: 'found'; readonly randomAddress: number }
  /** No device is left to find. */
  | { readonly outcome: 'none' };

/** Wire form of a `DiscoverResult`. */
export const DiscoverResultCodec: ValueType<DiscoverResult> = Values.union('outcome', {
  found: Values.struct({ randomAddress: Values.uint32() }),
  none: Values.struct({}),
});
