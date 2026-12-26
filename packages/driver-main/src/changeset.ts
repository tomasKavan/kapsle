import type { Entry } from '@kapsle/module-sdk';

/** What one namespace of a changeset does: `set` replaces a whole entry (03 §2.4). */
export type EntryChanges = {
  readonly set?: Readonly<Record<string, Entry>>;
  readonly remove?: readonly string[];
};

/** The argument of `validate` and `apply` (03 §2.4). */
export type Changeset = {
  readonly baseRevision: number;
  readonly drivers?: EntryChanges;
  readonly apis?: EntryChanges;
};
