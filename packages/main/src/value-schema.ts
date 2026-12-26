import type { Value } from '@kapsle/module-sdk';
import { z } from 'zod';

/** A `Value`; `z.json()` would give mutable arrays. */
export const value: z.ZodType<Value> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(value).readonly(),
    z.record(z.string(), value),
  ]),
);
