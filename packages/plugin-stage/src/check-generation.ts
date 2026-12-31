import { readGenerationRecord, unlikeLock } from './generation-record.js';

/** Whether a staged generation may become `current`, or why not (04 §9.2). */
export type GenerationCheck =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Checks the generation in `dir` against its `staged.json`. Only reads. */
export async function checkGeneration(dir: string): Promise<GenerationCheck> {
  const read = await readGenerationRecord(dir);
  if (!read.ok) return read;
  const names = unlikeLock(read.record);
  if (names.length === 0) return { ok: true };
  return { ok: false, reason: `staged.json and the lock differ in ${names.join(', ')}` };
}
