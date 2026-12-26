import type { WireError } from './wire-error.js';

/** What a failed request of a `KapsleClient` rejects with (33 §3.1). */
export class ClientError extends Error {
  readonly error: WireError;

  constructor(error: WireError) {
    super('code' in error ? `${error.kind}/${error.code}` : error.kind);
    this.name = 'ClientError';
    this.error = error;
  }
}
