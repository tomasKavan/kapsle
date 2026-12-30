/** The one HTTP listener of an api: the WebSocket and the HTTP routes (33 §8). */
export interface WsListener {
  /**
   * Listens, then advertises.
   *
   * @returns the bound port
   * @throws Error naming the port when it is taken, or when a TLS file is missing or invalid (29 §9)
   */
  start(): Promise<number>;
  /**
   * Closes the port, withdraws the advertisement and drains the sessions; a new HTTP request on a
   * connection still open answers 503. Resolves when the requests in flight, WebSocket and HTTP, are
   * answered, after 2 s for all together at the latest (33 §2.1).
   */
  drain(): Promise<void>;
  /**
   * Withdraws the advertisement, closes every session with 1001 and frees the port (29 §3).
   * Resolves within the 3 s of an api's `stop` (02 §8), also when an extension, a client or the
   * mDNS withdrawal never finishes.
   */
  stop(): Promise<void>;
}
