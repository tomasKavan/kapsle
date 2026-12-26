import type { Method } from './method.js';
import type { WireProof } from './wire-proof.js';

/** What the api asks for with `proofNeeded` (33 §3.1, 30 §8.2). */
export interface ProofNeed {
  readonly address: string;
  readonly method: Method;
  readonly kinds: readonly WireProof['kind'][];
  readonly nonce: string;
  readonly exp: number;
}
