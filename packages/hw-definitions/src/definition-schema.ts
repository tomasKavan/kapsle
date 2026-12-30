import { z } from 'zod';

import type { FileOnly } from './checked-file.js';
import { hexByte } from './hex-byte.js';
import { localizedText } from './localized-text.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

const natural = z.int().nonnegative();
const positive = z.int().positive();

const identifies = z.strictObject({
  models: z.exactOptional(z.array(z.string())),
  boardCodes: z.exactOptional(z.array(hexByte)),
  hardwareId: z.exactOptional(natural),
  minFirmware: z.exactOptional(natural),
});

const census = z.strictObject({
  di: z.exactOptional(natural),
  do: z.exactOptional(natural),
  ro: z.exactOptional(natural),
  ai: z.exactOptional(natural),
  ao: z.exactOptional(natural),
});

const block = z.strictObject({
  id: z.string(),
  type: z.enum(['holdingReg', 'inputReg', 'coil', 'discreteInput']),
  start: natural,
  count: positive,
  rate: z.string(),
});

const group = z.strictObject({ id: z.string(), label: localizedText });

// Other keys are fields of the `DeviceType`, checked when the definition is resolved.
const feature = z
  .object({
    kind: z.string(),
    count: positive,
    group: z.exactOptional(z.string()),
    label: z.exactOptional(z.string()),
    labels: z.exactOptional(z.array(z.string())),
  })
  .catchall(z.json());

/** The shape of a definition file (38 §3). */
export const definitionSchema: z.ZodType<UnresolvedDefinition & FileOnly> = z.strictObject({
  schema: z.literal(1),
  id: z.string(),
  transport: z.literal('modbus'),
  vendor: z.string(),
  device: z.string(),
  name: z.string(),
  handshake: z.string(),
  identifies: identifies.default(() => ({})),
  census: z.exactOptional(census),
  provenance: z.exactOptional(z.unknown()),
  blocks: z.array(block),
  groups: z.array(group).default(() => []),
  features: z.array(feature),
});
