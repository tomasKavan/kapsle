import { ClientError } from './client-error.js';

/** The connection ended before the response, or was not open (33 §3.1). Not exported. */
export function connectionLost(): ClientError {
  return new ClientError({ kind: 'ws', code: 'connection-lost' });
}
