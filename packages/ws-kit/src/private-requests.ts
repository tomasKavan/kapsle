import type { ResponseError } from '@kapsle/client';
import {
  parseAddress,
  type Address,
  type DriverId,
  type MessagingHandle,
} from '@kapsle/module-sdk';

import { refusedCall, refusedResponse } from './refused-access.js';

/** The requests through a private link: that driver's addresses only, as they are (33 §7). */
export function privateRequests(
  driver: DriverId,
  messaging: MessagingHandle,
): Pick<MessagingHandle, 'get' | 'set' | 'call'> {
  const other = (at: Address): ResponseError | undefined =>
    parseAddress(at).driverId === driver
      ? undefined
      : { kind: 'unknown-address', detail: `nothing is at ${at}` };
  return {
    async get(address, deadline, options) {
      const error = other(address);
      return error ? refusedResponse(error) : messaging.get(address, deadline, options);
    },
    async set(address, payload, deadline, options) {
      const error = other(address);
      return error ? refusedResponse(error) : messaging.set(address, payload, deadline, options);
    },
    call(address, payload, deadline) {
      const error = other(address);
      return error ? refusedCall(error) : messaging.call(address, payload, deadline);
    },
  };
}
