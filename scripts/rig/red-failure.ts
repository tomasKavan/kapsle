import type { DutName } from '@kapsle/rig';

import type { FileResult, RigResults } from './rig-results.ts';

/** One thing that failed in a run. */
export type RedFailure =
  /** The DUT could not be used or cleaned. */
  | { readonly kind: 'dut'; readonly dut: DutName; readonly problem: string }
  | { readonly kind: 'file'; readonly dut: DutName; readonly result: FileResult };

/** In the order of the run. A file that did not run is none: what stopped it is. */
export const redFailuresOf = ({ runs }: RigResults): readonly RedFailure[] =>
  runs.flatMap(({ dut, problem, files }): readonly RedFailure[] => [
    ...(problem === undefined ? [] : [{ kind: 'dut', dut, problem } as const]),
    ...files
      .filter(({ result }) => result !== 'green')
      .map((result) => ({ kind: 'file', dut, result }) as const),
  ]);

/** `rig06-extension-lost`, the same on both DUTs, or `MC.02` for the DUT itself. */
export const nameOfFailure = (failure: RedFailure): string =>
  failure.kind === 'dut' ? failure.dut : failure.result.file.replace(/\.test\.ts$/, '');
