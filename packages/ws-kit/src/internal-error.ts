import { randomUUID } from 'node:crypto';

import type { WireError } from '@kapsle/client';
import type { Logger } from '@kapsle/module-sdk';

/** Logs what stays inside the daemon and answers its reference (29 §8). */
export function internalError(
  log: Logger,
  msg: string,
  cause: unknown,
  fields: Record<string, unknown>,
): WireError {
  const ref = randomUUID();
  log.error(msg, cause, { ...fields, ref });
  return { kind: 'internal-error', ref };
}
