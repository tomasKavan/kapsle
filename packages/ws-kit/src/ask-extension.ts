import type { Value, WireError, WireRequest } from '@kapsle/client';
import type { Clock, Logger, Millis } from '@kapsle/module-sdk';

import type { ApiAddressClaim } from './api-addresses.js';
import { internalError } from './internal-error.js';
import type { Session } from './session.js';

export type ExtensionAnswer =
  { readonly ok: true; readonly body: Value } | { readonly ok: false; readonly error: WireError };

/** What `ApiRequestCtx.refuse` throws, to leave `onApiRequest` at once. */
class Refused extends Error {
  constructor(readonly error: WireError) {
    super('refused by the extension');
  }
}

async function runHook(
  log: Logger,
  { id, extension }: ApiAddressClaim,
  session: Session,
  msg: WireRequest,
): Promise<ExtensionAnswer> {
  try {
    const body = await extension.onApiRequest?.({
      session,
      msg,
      refuse: (error) => {
        throw new Refused(error);
      },
    });
    if (body !== undefined) return { ok: true, body };
    throw new Error('onApiRequest gave no value');
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.error };
    const fields = { extension: id, address: msg.address };
    return { ok: false, error: internalError(log, 'onApiRequest failed', error, fields) };
  }
}

/**
 * Runs `onApiRequest` for at most `budget` (33 §5); it does not reject. What comes later is dropped,
 * a late failure is still logged.
 */
export async function askExtension(
  { log, clock }: { readonly log: Logger; readonly clock: Clock },
  claim: ApiAddressClaim,
  session: Session,
  msg: WireRequest,
  budget: Millis,
): Promise<ExtensionAnswer> {
  const done = new AbortController();
  const expired = (): ExtensionAnswer => ({
    ok: false,
    error: { kind: 'deadline-exceeded', detail: 'onApiRequest did not answer in time' },
  });
  // rejects only when aborted, after the race is over
  const late = clock.sleep(budget, done.signal).then(expired, expired);
  try {
    return await Promise.race([runHook(log, claim, session, msg), late]);
  } finally {
    done.abort();
  }
}
