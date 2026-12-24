import type { Logger } from '@kapsle/module-sdk';

import type { LinkFaultKind } from './link-fault-kind.js';

/** Counts one fault of one end of a link, and logs it as `LinkFaultKind` says. */
export type ReportLinkFault = (kind: LinkFaultKind, detail?: string) => void;

/** The faults of one end of a link, counted for as long as that end lives. */
export function createLinkFaultLog(log: Logger, path: string): ReportLinkFault {
  const counts = new Map<string, number>();
  return (kind, detail) => {
    const key = JSON.stringify([kind, detail]);
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    // Only the powers of two: 1, 2, 4, 8, …
    if (!Number.isInteger(Math.log2(count))) return;
    log.warn('link fault', { kind, path, count, ...(detail === undefined ? {} : { detail }) });
  };
}
