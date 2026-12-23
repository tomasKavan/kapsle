import type { Issue } from '@kapsle/module-sdk';

/** A result, or every issue found (38 §5). */
export type Loaded<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly Issue[] };
