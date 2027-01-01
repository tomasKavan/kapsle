import { readFile } from 'node:fs/promises';

import type { DutName } from '@kapsle/rig';
import { z } from 'zod';

import { messageOf } from './message-of.ts';

/** What failed: a file on a DUT, or the DUT itself, which could not be used or cleaned. */
export interface Failure {
  readonly dut: DutName;
  /** `rig06-extension-lost.test.ts`; `null` for the DUT itself. */
  readonly file: string | null;
}

/** One cause, as the Analyst explains it. Every text may hold private data. */
export interface AnalysedCause {
  readonly title: string;
  /** What this cause made fail, at least one. */
  readonly failures: readonly Failure[];
  /** The log lines that matter, as plain text; they become a code block. */
  readonly evidence: string;
  /** Markdown, as `recommendation`. */
  readonly analysis: string;
  readonly recommendation: string;
  /** The open Bug with the same cause; `null` when the Analyst knows none. */
  readonly openBug: number | null;
}

/** The file the Analyst leaves for the job `report`, as JSON (test-rig/03 §6). */
export interface Analysis {
  /** The most important first. */
  readonly causes: readonly AnalysedCause[];
}

/** The check of an `Analysis`. The Analyst gets it as a JSON schema (`analysis-schema.ts`). */
export const AnalysisFile: z.ZodType<Analysis> = z.object({
  causes: z.array(
    z.object({
      title: z.string(),
      failures: z.array(z.object({ dut: z.enum(['MC.02', 'MC.03']), file: z.string().nullable() })),
      evidence: z.string(),
      analysis: z.string(),
      recommendation: z.string(),
      openBug: z.number().int().positive().nullable(),
    }),
  ),
});

/**
 * Reads the text of the Analyst. `undefined` when the file is missing, empty or malformed: the Bugs
 * then have their first two sections only. The reason goes to stderr, the private log.
 */
export async function readAnalysis(file: string): Promise<Analysis | undefined> {
  try {
    return AnalysisFile.parse(JSON.parse(await readFile(file, 'utf8')));
  } catch (error) {
    process.stderr.write(`no text of the Analyst: ${messageOf(error)}\n`);
    return undefined;
  }
}
