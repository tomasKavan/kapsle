/** The socket as the session protocol sees it, after the upgrade (33 §2). */
export interface WireConnection {
  send(frame: string): void;
  onFrame(cb: (frame: string) => void): void;
  onClose(cb: (code: number, reason: string) => void): void;
  close(code: number, reason?: string): void;
  /** Bytes sent and not yet taken by the client; without it nothing ever waits (33 §6.3). */
  bufferedBytes?(): number;
  /** Called each time the buffer has emptied. */
  onDrain?(cb: () => void): void;
}
