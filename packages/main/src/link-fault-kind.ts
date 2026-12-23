/**
 * What went wrong on a link (02 §2.3). The listener and the connector log each as a `warn` with the
 * fields `kind`, `path`, `count` and, when the system names a reason, `detail`. No field holds
 * anything of a frame.
 *
 * Equal `kind` and `detail` are one fault. Each end counts its faults for as long as it lives and
 * logs one only when its count is 1, 2, 4, 8, …: a fault that stays is seen, without flooding the log.
 */
export type LinkFaultKind =
  /** No connection could be made, also when nothing listens yet. */
  | 'connect-failed'
  /** The listener could not take a connection. */
  | 'accept-failed'
  /** An open connection broke. */
  | 'socket-error'
  /** A frame body that is not JSON. */
  | 'bad-json'
  /** A first frame that is no hello. */
  | 'bad-hello'
  /** A later frame that is no envelope. */
  | 'bad-envelope';
