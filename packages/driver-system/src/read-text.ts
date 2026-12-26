import type { Clock } from '@kapsle/module-sdk';

import type { HostResult, SystemHost } from './system-host.js';
import { withinReadBound } from './within-read-bound.js';

/** 17 §1: a read takes at most 1 MB. */
const MAX_BYTES = 1024 * 1024;

/** The text of a file within the bounds of 17 §1. */
export async function readText(
  host: SystemHost,
  clock: Clock,
  path: string,
  maxBytes: number = MAX_BYTES,
): Promise<HostResult<string>> {
  // One byte more than allowed tells a longer file from one that just fits.
  const read = await withinReadBound(clock, host.readFile(path, maxBytes + 1));
  if (!read.ok) return read;
  return read.value.length > maxBytes
    ? { ok: false, kind: 'unreadable', detail: `${path} is over ${String(maxBytes)} bytes` }
    : { ok: true, value: new TextDecoder().decode(read.value) };
}
