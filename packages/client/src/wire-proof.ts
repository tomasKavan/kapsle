/** Proof for a request that was answered with `proofNeeded` (30 §8.2). */
export interface WireProof {
  /** From the `proofNeeded` error. */
  readonly nonce: string;
  readonly kind: 'uv' | 'pin' | 'ack' | 'password';
  /** For `uv`. */
  readonly keyId?: string;
  /** For `uv`. */
  readonly sig?: string;
  /** For `pin`. */
  readonly pin?: string;
  /** For `password`. */
  readonly password?: string;
}
