import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { parse } from 'yaml';
import { z } from 'zod';

/** What the driver takes from the file. */
export interface AutogenFile {
  readonly transport: { readonly kind: 'modbus-tcp'; readonly host: string; readonly port: number };
  readonly devices: readonly { readonly unit: number; readonly definition: string }[];
}

/** The form of 14 §3. */
const autogenFile = z.object({
  schema: z.literal(1),
  // `generatedAt`, `generatedBy` and `fingerprint` are diagnostic only.
  generatedAt: z.string(),
  generatedBy: z.enum(['run.d', 'manual']),
  fingerprint: z.string(),
  transport: z.object({
    kind: z.literal('modbus-tcp'),
    host: z.string(),
    port: z.int().min(1).max(65535),
  }),
  devices: z.array(z.object({ unit: z.int().min(0).max(255), definition: z.string() })),
});

/**
 * Reads `<configDir>/autogen-onboard.yaml` (14 §3).
 *
 * @throws Error when the file is missing, cannot be read or has another form
 */
export async function readAutogenFile(configDir: string): Promise<AutogenFile> {
  const path = join(configDir, 'autogen-onboard.yaml');
  try {
    const document: unknown = parse(await readFile(path, 'utf8'), { logLevel: 'error' });
    return autogenFile.parse(document);
  } catch (error) {
    throw new Error(
      `Cannot use ${path}; it is written by \`autogen\` of \`kapsle-unipi\`: ${String(error)}`,
      { cause: error },
    );
  }
}
