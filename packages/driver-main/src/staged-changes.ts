import type { PackageReport } from './package-report.js';

/**
 * What a removal or a rollback staged (03 §2.5). It is no `PackageReport`: a removal leaves no
 * package to report, and a rollback may change several.
 */
export interface StagedChanges {
  readonly changes: PackageReport['changes'];
  /** Entries whose type or nested plugin is in one of `changes`, or is lost with the change. */
  readonly usedBy: PackageReport['usedBy'];
}
