/* eslint-disable @typescript-eslint/no-unused-vars -- stubs of the interface stage */
import type { Generation, GroupId, Tail } from '@kapsle/module-sdk';

/** What one change of the table touched; an answer reads the state of each as it is now. */
export interface TableChange {
  readonly tails: readonly Tail[];
  readonly groups: readonly GroupId[];
  /** Kinds bound for the first time. */
  readonly kinds: readonly string[];
}

/** The `Generation` of one table and its last changes (09 §3.10). */
export class ChangeLog {
  constructor(readonly epoch: string) {}

  get generation(): Generation {
    throw new Error('NotImplemented: ChangeLog.generation');
  }

  /** Raises `n` by one. */
  record(_change: TableChange): void {
    throw new Error('NotImplemented: ChangeLog.record');
  }

  /** The changes after `since`, merged; `undefined` when only `full` can answer. */
  since(_since: Generation): TableChange | undefined {
    throw new Error('NotImplemented: ChangeLog.since');
  }
}
