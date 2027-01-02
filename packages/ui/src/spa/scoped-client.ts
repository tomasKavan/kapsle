import type { KapsleClient } from '@kapsle/client';

/** The one session as a view or a `background` gets it. */
export interface ScopedClient {
  /**
   * Its `close` is `end`: a module cannot close the session of the others. Its `reconnect` does
   * nothing: when to connect is the host's (34-02-03 §5).
   */
  readonly client: KapsleClient;
  /** Ends the subscriptions and state listeners made through `client`, and no others. */
  end(): void;
}

export function scopeClient(session: KapsleClient): ScopedClient {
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
      subscribe: (address, on) => keep(() => session.subscribe(address, on)),
      onState: (fn) => keep(() => session.onState(fn)),
      reconnect: () => {
        throw new Error('NotImplemented: reconnect');
      },
      close: end,
    },
    end,
  };
}
