import type { Logger } from '@kapsle/module-sdk';

import type { LinkFaultKind } from './link-fault-kind.js';
import { createRepeatCounter } from './repeat-counter.js';

/** Counts one fault of one end of a link, and logs it as `LinkFaultKind` says. */
export type ReportLinkFault = (kind: LinkFaultKind, detail?: string) => void;

/** The faults of one end of a link, counted for as long as that end lives. */
export function createLinkFaultLog(log: Logger, path: string): ReportLinkFault {
  const counted = createRepeatCounter();
  return (kind, detail) => {
    const count = counted(JSON.stringify([kind, detail]));
    if (count === undefined) return;
    log.warn('link fault', { kind, path, count, ...(detail === undefined ? {} : { detail }) });
  };
}
