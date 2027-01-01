import type { DutName } from '@kapsle/rig';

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

/**
 * Reads the text of the Analyst. `undefined` when the file is missing, empty or malformed: the Bugs
 * then have their first two sections only.
 */
export function readAnalysis(file: string): Promise<Analysis | undefined> {
  return Promise.reject(new Error(`NotImplemented: readAnalysis of ${file}`));
}
