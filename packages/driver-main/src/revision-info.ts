import type { InstanceKey } from '@kapsle/module-sdk';

/** One kept revision, as `revisions` lists it (03 §2.4). */
export type RevisionInfo = {
  readonly revision: number;
  readonly at: Date;
  readonly changed: readonly InstanceKey[];
};
