import type { Secrets } from './secrets.js';

/** `unreadable`: the file is there and does not parse as a secrets file. It is never written over. */
export type ReadSecrets =
  | { readonly ok: true; readonly secrets: Secrets }
  | { readonly ok: false; readonly kind: 'unreadable' };

/**
 * Reads `config.secrets.yaml` (03 §4, §5.1); a missing file holds no secret. Nothing of the file's
 * text gets into an error or a log line.
 */
export function readSecrets(path: string): Promise<ReadSecrets> {
  return Promise.reject(new Error(`NotImplemented: readSecrets ${path}`));
}
