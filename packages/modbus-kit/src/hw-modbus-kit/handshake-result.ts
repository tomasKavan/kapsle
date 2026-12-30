/** The answer of one handshake attempt (12 §10). */
export interface HandshakeResult {
  readonly ok: boolean;
  readonly reason?:
    'unreachable' | 'timeout' | 'hardware-id-mismatch' | 'census-mismatch' | 'firmware-below-floor';
  readonly detail?: string;
}
