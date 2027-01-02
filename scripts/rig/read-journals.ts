import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import type { DutName } from '@kapsle/rig';

import { messageOf } from './message-of.ts';
import type { Reading, RigResults } from './rig-results.ts';

/**
 * Reads the text of the journal of each DUT. One that cannot be read is no reason to stop.
 *
 * @param dir the archive of the job `rig`, unpacked
 */
export async function readJournals(
  dir: string,
  { runs }: RigResults,
): Promise<ReadonlyMap<DutName, Reading<string>>> {
  const journals = new Map<DutName, Reading<string>>();
  for (const { dut, journal } of runs) {
    journals.set(dut, journal.ok ? await readInside(dir, journal.value) : journal);
  }
  return journals;
}

/** Refuses a link: it may lead to any file of this machine, and the text gets public. */
async function readInside(dir: string, name: string): Promise<Reading<string>> {
  try {
    const file = path.join(await realpath(dir), name);
    if ((await realpath(file)) !== file) return { ok: false, reason: `${name} is a link` };
    return { ok: true, value: await readFile(file, 'utf8') };
  } catch (error) {
    return { ok: false, reason: messageOf(error) };
  }
}
