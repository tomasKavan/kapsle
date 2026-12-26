/** The part of a WebSocket the client uses, so that a test can stand in for it. */
export interface ClientSocket {
  send(frame: string): void;
  close(code?: number, reason?: string): void;
  onOpen(cb: () => void): void;
  onFrame(cb: (frame: string) => void): void;
  /** Also called when the connection never opened. */
  onClose(cb: (code: number) => void): void;
}
