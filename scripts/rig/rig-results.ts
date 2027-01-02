import type { DutName, SelfCheck } from '@kapsle/rig';

import type { SourceCommit } from './source-commit.ts';

/** The name of the JSON in the archive for the job `report`. */
export const RESULTS_FILE = 'results.json';

/** A value of a DUT, or why it could not be read, e.g. `kapsle is not installed`. */
export type Reading<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

export interface FailedTest {
  /** With the titles of its suites: `Digital inputs > [14 §10] a rising edge arrives …`. */
  readonly title: string;
  readonly message: string;
}

/** One vitest run of one file. */
export type FileAttempt =
  | { readonly green: true }
  | {
      readonly green: false;
      /** Empty when the file failed outside a test. */
      readonly failedTests: readonly FailedTest[];
      /** What failed outside a test: a hook, the import, no end in time, no readable result. */
      readonly problem?: string;
    };

export interface FileResult {
  /** `rig05-extensions.test.ts` */
  readonly file: string;
  /**
   * `always`: red twice. `sometimes`: red, then green. `once`: red and not run again, which is so
   * for `soak` only. Each but `green` makes the run red.
   */
  readonly result: 'green' | 'always' | 'sometimes' | 'once';
  /** One, or two when the first was red. */
  readonly attempts: readonly FileAttempt[];
}

export interface DutResult {
  readonly dut: DutName;
  /** In the order they ran. */
  readonly files: readonly FileResult[];
  /** Files of the plan that did not run. `problem` says why, or `rig01` is red. */
  readonly notRun: readonly string[];
  /** Why the DUT could not be tested: it does not answer, or it could not be cleaned. */
  readonly problem?: string;
  /**
   * The journal of `kapsle` since this DUT was taken into use, also over its restarts. The value is
   * a file of the archive: `MC.02/journal.log`.
   */
  readonly journal: Reading<string>;
  /** Exit code 1 means that it found issues; they are in `output`. */
  readonly configCheck: Reading<{ readonly code: number; readonly output: string }>;
  readonly versions: {
    readonly kapsle: Reading<string>;
    readonly kapsleUnipi: Reading<string>;
    readonly node: Reading<string>;
    readonly debian: Reading<string>;
  };
}

/** What must not reach a public issue (test-rig/03 §6): of the host and of each DUT of the run. */
export interface Hidden {
  /** IP and MAC addresses. */
  readonly addresses: readonly string[];
  readonly hostNames: readonly string[];
  readonly serialNumbers: readonly string[];
  /** What could not be read, one line each: `serial number of MC.02`. */
  readonly unread: readonly string[];
}

/**
 * `results.json`, all that `report` knows of a run (test-rig/03 §3, §4). It holds private data, see
 * `hide`, so the archive stays in the private repository.
 */
export interface RigResults {
  readonly commit: SourceCommit;
  /** The checksum of the release files (basics/08 §3). */
  readonly checksum: string;
  /** As it was given: `full`, `soak` or `rig05,rig06`. */
  readonly suite: string;
  /** The DUTs of the run. */
  readonly duts: readonly DutName[];
  /**
   * `rig broken`: the first reset or the self-check failed and no test ran, or every test was green
   * and the last reset failed.
   */
  readonly result: 'green' | 'red' | 'rig broken';
  /** What failed outside a DUT: a reset, or the self-check when it gave no result. */
  readonly problems: readonly string[];
  /** `null` when it gave no result. */
  readonly selfCheck: SelfCheck | null;
  /** One for each DUT of the run that was taken into use; empty after `rig broken` by the self-check. */
  readonly runs: readonly DutResult[];
  readonly hide: Hidden;
}
