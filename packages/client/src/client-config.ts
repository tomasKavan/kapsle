import type { Control } from './control.js';
import type { ProofNeed } from './proof-need.js';
import type { Value } from './value.js';
import type { WireProof } from './wire-proof.js';

/** The argument of `createClient` (33 §3.1). */
export interface ClientConfig {
  readonly url: string;
  /** Extra hello keys, e.g. `lang` (32). */
  readonly hello?: () => Record<string, Value>;
  readonly onControl?: (msg: Control) => void;
  /** Hears every close code. */
  readonly onClose?: (code: number) => void;
  /** Called on `proofNeeded`; the request is sent again with the answer. */
  readonly proof?: (need: ProofNeed) => Promise<WireProof>;
  /** Default 500 … 10 000 ms, jittered. */
  readonly reconnect?: { readonly minMs: number; readonly maxMs: number };
}
