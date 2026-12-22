import type { ValueSchema } from '@kapsle/client';

import type { Codec } from './codec.js';

/** A codec and the schema that describes it, built together by `Values` (06 §2). */
export interface ValueType<T> {
  readonly codec: Codec<T>;
  readonly schema: ValueSchema;
}

/** The decoded type of a value type. */
export type Infer<C> = C extends ValueType<infer T> ? T : never;
