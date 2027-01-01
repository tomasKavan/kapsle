import type { KapsleClient } from '@kapsle/client';

import type { InspectorHost } from './inspector-host.js';

/** The host of an `inspector-extension` (34-02-03 §5). */
export interface ExtensionHost {
  /** Absent before the hello: there is no session yet. */
  readonly client?: KapsleClient;
  notify: InspectorHost['notify'];
  t: InspectorHost['t'];
}
