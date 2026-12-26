/** The socket as the session protocol sees it, after the upgrade (33 §2). */
export interface WireConnection {
  send(frame: string): void;
  onFrame(cb: (frame: string) => void): void;
  onClose(cb: (code: number, reason: string) => void): void;
  close(code: number, reason?: string): void;
}
