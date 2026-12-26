import type { Entry } from '@kapsle/module-sdk';
import { z } from 'zod';

import { value } from './value-schema.js';

export const entrySchema: z.ZodType<Entry> = z
  .object({
    type: z.string(),
    run: z.enum(['worker_thread', 'child_process']).exactOptional(),
    drivers: z.array(z.string()).readonly().exactOptional(),
  })
  .catchall(value);
