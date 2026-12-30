import type { DynamicFile } from '@kapsle/module-sdk';
import { z } from 'zod';

import { entrySchema } from './entry-schema.js';

/** The candidate of `validate` and `apply`, as it crosses the control channel. */
export const dynamicFileSchema: z.ZodType<DynamicFile> = z.object({
  revision: z.number(),
  drivers: z.record(z.string(), entrySchema),
  apis: z.record(z.string(), entrySchema),
});
