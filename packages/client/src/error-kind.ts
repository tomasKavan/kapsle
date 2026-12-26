/** Why a request failed; 05 §8 says what each one means. */
export type ErrorKind =
  | 'unknown-address'
  | 'unsupported-method'
  | 'bad-payload'
  | 'not-subscribed'
  | 'not-ready'
  | 'unreachable'
  | 'timeout'
  | 'deadline-exceeded'
  | 'link-down'
  | 'internal-error'
  | 'domain-error';
