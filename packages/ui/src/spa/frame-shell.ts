import type { LocalizedText } from '@kapsle/client';
import type { ShallowRef } from 'vue';

import type { PageStack } from './page-stack.js';
import type { Shell } from './shell.js';
import type { SpaLog } from './spa-log.js';

/** The `Shell` the frame is drawn from. */
export interface FrameShell extends Shell {
  /** What `setMenuLabel` set, by namespace. A label makes a new map. */
  readonly menuLabels: Readonly<ShallowRef<ReadonlyMap<string, LocalizedText>>>;
  readonly page: PageStack['content'];
}

/** `notify`, `confirm` and `askProof` only go to the log, as in `createLogShell`. */
export function createFrameShell(log: SpaLog): FrameShell {
  throw new Error(`NotImplemented: createFrameShell over a ${typeof log}`);
}
