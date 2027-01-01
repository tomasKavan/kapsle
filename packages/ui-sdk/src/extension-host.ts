import type { KapsleClient } from '@kapsle/client';

import type { InspectorHost } from './inspector-host.js';
import type { ProofEntry } from './proof-entry.js';
import type { ProofRequest } from './proof.js';

/** The host of an `inspector-extension` (34-02-03 §5). */
export interface ExtensionHost {
  /** Absent before the hello: there is no session yet. */
  readonly client?: KapsleClient;
  notify: InspectorHost['notify'];
  t: InspectorHost['t'];
  /**
   * Only asks: the extension makes the `Proof` from the answer. The host does not store or log it.
   *
   * @returns `null` when cancelled
   */
  askProof(req: ProofRequest): Promise<ProofEntry | null>;
}
