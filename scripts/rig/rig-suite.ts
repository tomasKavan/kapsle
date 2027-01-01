import type { DutName } from '@kapsle/rig';

/** What one DUT runs. */
export interface DutPlan {
  readonly dut: DutName;
  /** Names of test files, `rig01-install.test.ts`, in the order they run; the first is `rig01`. */
  readonly files: readonly string[];
}

export type RigPlanResult =
  | {
      readonly ok: true;
      /** MC.02 before MC.03; only a DUT that runs something. */
      readonly plan: readonly DutPlan[];
    }
  /** `message` holds the name that is refused. */
  | { readonly ok: false; readonly message: string };

export interface RigRequest {
  /**
   * `full`, `soak`, or files with commas between them: `rig05,rig06`. A file is named by its number
   * or by its whole name, `rig05-extensions`.
   */
  readonly suite: string;
  /** `MC.02` or `MC.03`; empty for both. */
  readonly dut: string;
  /** The names of all files in `tests/e2e/rig`, in any order; those that are no tests are ignored. */
  readonly files: readonly string[];
}

/** The long run (test-rig/02 §4.4), a suite of its own. */
export const SOAK_FILE = 'soak.test.ts';

const DUTS: readonly DutName[] = ['MC.02', 'MC.03'];
const RIG_FILE = /^rig\d\d-.+\.test\.ts$/;
/** The table of test-rig/02 §4; MC.02 has all files. */
const OF_MC03 = /^rig(01|02|03|04|10)-/;

/**
 * Chooses the files of a run (test-rig/03 §2, the table of test-rig/02 §4). `rig01` is always the
 * first. A file that MC.03 does not have is left out there. Refused: an unknown file or DUT, an empty
 * suite, `soak` on MC.03, and tests without a `rig01`.
 */
export function planRigRun({ suite, dut, files }: RigRequest): RigPlanResult {
  const duts = DUTS.filter((one) => dut === '' || one === dut);
  if (duts.length === 0) return refused(`unknown dut '${dut}', it is MC.02 or MC.03`);
  if (suite === '') return refused('the suite is empty');

  const all = files.filter((file) => RIG_FILE.test(file)).sort();
  const first = all.filter((file) => isNamed(file, 'rig01'));
  if (first.length === 0) return refused('the tests have no rig01, which installs kapsle');

  if (suite === 'soak') {
    if (!duts.includes('MC.02')) return refused(`soak runs on MC.02 only, not on ${dut}`);
    if (!files.includes(SOAK_FILE)) return refused(`the tests have no ${SOAK_FILE}`);
    return { ok: true, plan: [{ dut: 'MC.02', files: [...first, SOAK_FILE] }] };
  }

  const names = suite === 'full' ? [] : suite.split(',');
  const unknown = names.filter((name) => !all.some((file) => isNamed(file, name)));
  if (unknown.length > 0) {
    return refused(`unknown in the suite: ${unknown.map((name) => `'${name}'`).join(', ')}`);
  }
  const chosen =
    suite === 'full'
      ? all
      : all.filter((file) => ['rig01', ...names].some((name) => isNamed(file, name)));
  const plan = duts.map((one) => ({
    dut: one,
    files: one === 'MC.03' ? chosen.filter((file) => OF_MC03.test(file)) : chosen,
  }));
  return { ok: true, plan };
}

const refused = (message: string): RigPlanResult => ({ ok: false, message });

/** `rig05` and `rig05-extensions` name `rig05-extensions.test.ts`. */
const isNamed = (file: string, name: string): boolean =>
  file === `${name}.test.ts` || file.slice(0, file.indexOf('-')) === name;
