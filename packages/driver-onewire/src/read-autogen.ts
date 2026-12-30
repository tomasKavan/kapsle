import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { parse } from 'yaml';
import { z } from 'zod';

const AutogenFile = z.object({
  schema: z.literal(1),
  generatedAt: z.string(),
  generatedBy: z.string(),
  transport: z.object({
    kind: z.literal('owserver'),
    host: z.string().min(1),
    port: z.number().int().min(1).max(65_535),
  }),
});

/**
 * The endpoint of `<configDir>/autogen-onewire.yaml` (16 §3).
 *
 * @throws (rejects) when the file is missing or has another form
 */
export async function readAutogen(configDir: string): Promise<{ host: string; port: number }> {
  const path = join(configDir, 'autogen-onewire.yaml');
  try {
    const { transport } = AutogenFile.parse(parse(await readFile(path, 'utf8')));
    return { host: transport.host, port: transport.port };
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`cannot use ${path}, which kapsle-unipi writes: ${why}`, { cause });
  }
}
