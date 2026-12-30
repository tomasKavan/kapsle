import type { Value } from '@kapsle/module-sdk';

import { listRevisions, readStored, revisionPath } from './state-files.js';

/**
 * The newest revision copy (03 §5.1). `undefined` when there is none that can be read: then no
 * entry counts as written by `main`, and what no schema describes stays hidden (03 §4).
 */
export async function readNewestRevision(stateDir: string): Promise<Value | undefined> {
  try {
    const newest = (await listRevisions(stateDir)).at(-1);
    if (newest === undefined) return undefined;
    const copy = await readStored(revisionPath(stateDir, newest));
    return copy.state === 'read' ? copy.content : undefined;
  } catch {
    return undefined;
  }
}
