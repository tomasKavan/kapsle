import type { Value, WireError, WireRequest } from '@kapsle/client';
import type { Logger } from '@kapsle/module-sdk';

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

/** Runs `onApiRequest`; it does not reject. */
export async function askExtension(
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
