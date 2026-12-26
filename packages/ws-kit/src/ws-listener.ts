/** The one HTTP listener of an api: the WebSocket and the HTTP routes (33 §8). */
export interface WsListener {
  /**
   * Listens, then advertises.
   *
   * @returns the bound port
   * @throws Error naming the port when it is taken, or when a TLS file is missing or invalid (29 §9)
   */
  start(): Promise<number>;
  /** Withdraws the advertisement, closes every session with 1001 and frees the port (29 §3). */
  stop(): Promise<void>;
}
