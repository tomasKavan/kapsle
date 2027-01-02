import type { KapsleClient } from '@kapsle/client';

import { loggedCallback } from './logged-callback.js';
import type { SpaLog } from './spa-log.js';

/**
 * `session` with callbacks that are safe for it: `client` calls all of an address in one loop, so one
 * that throws would take the event from the others (34-02-03 §5).
 */
export function loggedClient(session: KapsleClient, log: SpaLog): KapsleClient {
  return {
    get state() {
      return session.state;
    },
    get hello() {
      return session.hello;
    },
    get: (address, opts) => session.get(address, opts),
    set: (address, payload, opts) => session.set(address, payload, opts),
    call: (address, payload, opts) => session.call(address, payload, opts),
    subscribe: (address, on) =>
      session.subscribe(address, loggedCallback(log, `a subscriber of ${address}`, on)),
    send: () => {
      throw new Error('NotImplemented: send of an extension');
    },
    onState: (fn) => session.onState(loggedCallback(log, 'a listener of the connection state', fn)),
    reconnect: () => {
      session.reconnect();
    },
    close: () => {
      session.close();
    },
  };
}
