import type { InstanceKey } from '@kapsle/module-sdk';

/** One value of the secrets file (03 §4). */
export interface Secret {
  /** The only entry its ref is valid in. */
  readonly owner: InstanceKey;
  /** As an entry would hold it: `bytes` in its wire form (06). */
  readonly value: string;
}

/** The secrets file: each value by its ref (03 §4). */
export type Secrets = Readonly<Record<string, Secret>>;
