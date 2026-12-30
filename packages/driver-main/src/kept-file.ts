import type { Value } from '@kapsle/module-sdk';

/** A kept `DynamicFile`, as written: a hand may have left an entry that is no `Entry`. */
export type KeptFile = {
  readonly revision: number;
  readonly drivers: Readonly<Record<string, Value>>;
  readonly apis: Readonly<Record<string, Value>>;
};
