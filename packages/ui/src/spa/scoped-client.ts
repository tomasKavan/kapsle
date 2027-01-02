import type { KapsleClient } from '@kapsle/client';

/** The one session as a view or a `background` gets it. */
export interface ScopedClient {
  /** Its `close` is `end`: a module cannot close the session of the others. */
  readonly client: KapsleClient;
  /** Ends the subscriptions and state listeners made through `client`, and no others. */
  end(): void;
}

export function scopeClient(session: KapsleClient): ScopedClient {
  throw new Error(`NotImplemented: scopeClient of a client that is ${session.state}`);
}
