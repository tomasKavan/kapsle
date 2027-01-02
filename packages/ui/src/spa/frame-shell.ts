import type { LocalizedText } from '@kapsle/client';
import { shallowRef, type ShallowRef } from 'vue';

import { createLogShell } from './log-shell.js';
import { createPageStack, type PageStack } from './page-stack.js';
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
  const menuLabels = shallowRef<ReadonlyMap<string, LocalizedText>>(new Map());
  const pages = createPageStack();
  return {
    ...createLogShell(log),
    menuLabels,
    page: pages.content,
    setMenuLabel: (namespace, text) => {
      menuLabels.value = new Map([...menuLabels.value, [namespace, text]]);
    },
    openPage: pages.open,
  };
}
