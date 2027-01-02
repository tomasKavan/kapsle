import type { KapsleClient } from '@kapsle/client';

import { loggedClient } from './logged-client.js';
import type { SpaLog } from './spa-log.js';

/** The one session as a view or a `background` gets it. */
export interface ScopedClient {
  /**
   * Its `close` is `end`: a module cannot close the session of the others. Its `reconnect` and `send`
   * do nothing: when to connect is the host's, control messages are the extensions' (34-02-03 §5).
   */
  readonly client: KapsleClient;
  /** Ends the subscriptions and state listeners made through `client`, and no others. */
  end(): void;
}

export interface ScopedClientDeps {
  readonly session: KapsleClient;
  /** Gets what a subscriber or a state listener threw. The others are still told (34-02-03 §5). */
  readonly log: SpaLog;
}

export function scopeClient({ session, log }: ScopedClientDeps): ScopedClient {
  const logged = loggedClient(session, log);
  const open = new Set<() => void>();
  let ended = false;

  const keep = (start: () => () => void): (() => void) => {
    // a module may still subscribe after its end, from a promise that settled late
    if (ended) return () => undefined;
    const stop = start();
    const release = (): void => {
      if (open.delete(release)) stop();
    };
    open.add(release);
    return release;
  };
  const end = (): void => {
    ended = true;
    for (const release of [...open]) release();
  };

  return {
    client: {
      get state() {
        return session.state;
      },
      get hello() {
        return session.hello;
      },
      get: (address, opts) => session.get(address, opts),
      set: (address, payload, opts) => session.set(address, payload, opts),
      call: (address, payload, opts) => session.call(address, payload, opts),
      subscribe: (address, on) => keep(() => logged.subscribe(address, on)),
      send: () => {
        throw new Error('NotImplemented: send of a module');
      },
      onState: (fn) => keep(() => logged.onState(fn)),
      reconnect: () => undefined,
      close: end,
    },
    end,
  };
}
