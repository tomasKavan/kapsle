import type { Generation, GroupId, Tail } from '@kapsle/module-sdk';

/** What one change of the table touched; an answer reads the state of each as it is now. */
export interface TableChange {
  readonly tails: readonly Tail[];
  readonly groups: readonly GroupId[];
  /** Kinds bound for the first time. */
  readonly kinds: readonly string[];
}

/** The changes kept, a constant of 09 §3.10. */
const kept = 16;

/** The `Generation` of one table and its last changes (09 §3.10). */
export class ChangeLog {
  readonly #changes: TableChange[] = [];
  #n = 0;

  constructor(readonly epoch: string) {}

  get generation(): Generation {
    return { epoch: this.epoch, n: this.#n };
  }

  /** Raises `n` by one. */
  record(change: TableChange): void {
    this.#n += 1;
    this.#changes.push(change);
    if (this.#changes.length > kept) this.#changes.shift();
  }

  /** The changes after `since`, merged; `undefined` when only `full` can answer. */
  since(since: Generation): TableChange | undefined {
    const behind = this.#n - since.n;
    if (since.epoch !== this.epoch || !Number.isInteger(behind)) return undefined;
    if (behind < 0 || behind > this.#changes.length) return undefined;
    const after = this.#changes.slice(this.#changes.length - behind);
    return {
      tails: [...new Set(after.flatMap((change) => change.tails))],
      groups: [...new Set(after.flatMap((change) => change.groups))],
      kinds: after.flatMap((change) => change.kinds),
    };
  }
}
