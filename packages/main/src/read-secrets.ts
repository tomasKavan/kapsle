import { z } from 'zod';

import type { Secrets } from './secrets.js';
import { readStored } from './state-files.js';

/** `unreadable`: the file is there and does not parse as a secrets file. It is never written over. */
export type ReadSecrets =
  | { readonly ok: true; readonly secrets: Secrets }
  | { readonly ok: false; readonly kind: 'unreadable' };

const secretsFile = z.record(
  z.string(),
  z.strictObject({
    owner: z.templateLiteral([z.enum(['drivers', 'apis']), '.', z.string()]),
    value: z.string(),
  }),
);

/**
 * Reads `config.secrets.yaml` (03 §4, §5.1); a missing file holds no secret. Nothing of the file's
 * text gets into an error or a log line.
 */
export async function readSecrets(path: string): Promise<ReadSecrets> {
  const file = await readStored(path);
  if (file.state === 'missing') return { ok: true, secrets: {} };
  const secrets = file.state === 'read' ? secretsFile.safeParse(file.content).data : undefined;
  return secrets === undefined ? { ok: false, kind: 'unreadable' } : { ok: true, secrets };
}
