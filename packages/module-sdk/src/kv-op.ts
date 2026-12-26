import type { Value } from '@kapsle/client';

/** One write of a `batch` (10 §3). */
export type KvOp =
  | {
      readonly op: 'set';
      readonly key: string;
      readonly value: Value;
      readonly sensitive?: boolean;
    }
  | { readonly op: 'delete'; readonly key: string };
