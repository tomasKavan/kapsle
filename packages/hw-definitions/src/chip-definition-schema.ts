import { z } from 'zod';

import type { FileOnly } from './checked-file.js';
import type { ChipDefinition } from './chip-definition.js';
import { hexByte } from './hex-byte.js';

const feature = z.strictObject({
  kind: z.string(),
  attribute: z.string(),
  disabled: z.boolean().default(false),
});

/** The shape of a 1-Wire chip file (38 §3, 16 §4). */
export const chipDefinitionSchema: z.ZodType<ChipDefinition & FileOnly> = z.strictObject({
  schema: z.literal(1),
  id: z.string(),
  transport: z.literal('onewire'),
  vendor: z.string(),
  device: z.string(),
  name: z.string(),
  identifies: z.strictObject({ familyCode: hexByte.transform((code) => code.toUpperCase()) }),
  provenance: z.exactOptional(z.unknown()),
  features: z.array(feature),
});
