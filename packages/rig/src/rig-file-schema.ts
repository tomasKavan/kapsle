import { z } from 'zod';

import { isName } from './is-name.js';
import { relayContact } from './relay-contact.js';
import type { RigFile } from './rig-file.js';

const name = z
  .string()
  .refine(isName, { error: ({ input }) => `${String(input)} is not a name of the rig` });

const contact = name.refine((text) => relayContact(text) !== undefined, {
  error: ({ input }) => `${String(input)} is not a NO or NC contact of the host`,
});

const dut = z.strictObject({
  host: z.string().min(1),
  ssh: z.string().min(1),
  ws: z.int().min(1).max(65_535),
  sysfs: z.string().min(1),
  parts: z.array(name),
  line: z.string().min(1).exactOptional(),
});

const loop = z.strictObject({
  from: name,
  to: name,
  tolerance: z.number().positive().exactOptional(),
});

/** The shape of `rig.yaml` and the form of its names (test-rig/02 §1). */
export const rigFileSchema: z.ZodType<RigFile> = z.strictObject({
  duts: z.strictObject({ 'MC.02': dut, 'MC.03': dut }),
  cuts: z.record(name, contact),
  dali: z.strictObject({ 'DL.01': contact, 'DL.04': contact }),
  wires: z.array(loop.extend({ invert: z.boolean().default(false) })),
  loops: z.array(loop),
  calibration: z.record(name, z.strictObject({ gain: z.number(), offset: z.number() })),
});
