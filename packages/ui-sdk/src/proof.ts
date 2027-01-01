import type { ProofNeed, WireProof } from '@kapsle/client';

/** What the api asks an extension to prove (33 §3.1). */
export type ProofRequest = ProofNeed;

/** The answer to a `ProofRequest` (33 §3). */
export type Proof = WireProof;
