import type { Assembly, ControlSnapshot, InstanceKey } from '@kapsle/module-sdk';

/** A change of the packages that the restart would activate. */
export interface AssemblyChange {
  /** What runs, not what is staged already. */
  readonly running: Assembly;
  readonly after: Assembly;
  readonly snapshot: ControlSnapshot;
  /** The names of the packages the change is about. */
  readonly packages: ReadonlySet<string>;
}

/** The config entries a change of the packages touches; each key once. */
export interface AffectedEntries {
  /** Their type or nested plugin is in one of `packages`, before or after, or is lost. */
  readonly usedBy: readonly InstanceKey[];
  /** Static entries whose `type` is lost: with one, the change is refused as `in-use`. */
  readonly inUse: readonly InstanceKey[];
}

/**
 * The one rule of 03 §2.5 for every change of the packages: a plugin is lost when it is there now
 * and not after the restart, whichever package it is in.
 */
export function affectedEntries({ packages }: AssemblyChange): AffectedEntries {
  throw new Error(`NotImplemented: affectedEntries of ${[...packages].join(', ')}`);
}
