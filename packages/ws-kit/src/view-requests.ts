import type { ResponseError, WireRequest } from '@kapsle/client';
import type { MessagingHandle, Response } from '@kapsle/module-sdk';

import type { Gate } from './gate.js';
import { refusedCall, refusedResponse } from './refused-access.js';

type Requests = Pick<MessagingHandle, 'get' | 'set' | 'call'>;

type Checked =
  | { readonly ok: true; filter(res: Response): Response }
  | { readonly ok: false; readonly error: ResponseError };

/**
 * The requests of the api's view: what clients reach (33 §5), with no hook, no `origin.client` and
 * the `actor` members as the extension wrote them (33 §7).
 */
export function viewRequests(gate: Gate, messaging: MessagingHandle): Requests {
  const check = (msg: Omit<WireRequest, 'id'>): Checked => {
    const sent = { id: '', ...msg };
    const checked = gate.prepare(sent).check(sent, new Map());
    if (!checked.ok) return checked;
    return {
      ok: true,
      filter: (res) => (res.ok ? { ...res, body: checked.filter(res.body) } : res),
    };
  };
  return {
    async get(address, deadline, options) {
      const checked = check({ method: 'GET', address, ...(options && { options }) });
      if (!checked.ok) return refusedResponse(checked.error);
      return checked.filter(await messaging.get(address, deadline, options));
    },
    async set(address, payload, deadline, options) {
      const checked = check({ method: 'SET', address, payload, ...(options && { options }) });
      if (!checked.ok) return refusedResponse(checked.error);
      return checked.filter(await messaging.set(address, payload, deadline, options));
    },
    call(address, payload, deadline) {
      const checked = check({
        method: 'CALL',
        address,
        ...(payload === undefined ? {} : { payload }),
      });
      // no filter: what a `CALL` of a field or of `$refs` answers goes out as it is
      return checked.ok ? messaging.call(address, payload, deadline) : refusedCall(checked.error);
    },
  };
}
