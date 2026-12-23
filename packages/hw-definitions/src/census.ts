/** Channel counts the handshake reads from the board (38 §3.1). */
export interface Census {
  readonly di?: number;
  readonly do?: number;
  readonly ro?: number;
  readonly ai?: number;
  readonly ao?: number;
}
