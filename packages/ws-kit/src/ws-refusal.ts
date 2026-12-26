/** An extension's rejection of a connection, made by `ws.refusal` (33 §7). */
export interface WsRefusal extends Error {
  readonly code: number;
  readonly reason?: string;
}
