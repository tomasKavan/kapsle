/** What the api allows one session (33 §2). */
export interface Limits {
  /** The largest message from the client. */
  readonly maxMessageBytes: number;
  /** Per session. */
  readonly maxSubscriptions: number;
  readonly defaultTimeoutMs: number;
  readonly maxTimeoutMs: number;
}
