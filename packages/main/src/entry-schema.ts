import type { Entry, Placement } from '@kapsle/module-sdk';
import { z } from 'zod';

import { value } from './value-schema.js';

const run = z.enum(['worker_thread', 'child_process']);
const drivers = z.array(z.string()).readonly();

/** The optional members of an `Entry`'s head (02 §7 step 3). */
export const entryHead: {
  readonly run: z.ZodType<Placement>;
  readonly drivers: z.ZodType<readonly string[]>;
} = { run, drivers };

export const entrySchema: z.ZodType<Entry> = z
  .object({ type: z.string(), run: run.exactOptional(), drivers: drivers.exactOptional() })
  .catchall(value);
