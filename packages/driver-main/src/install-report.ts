import type { ControlSnapshot } from '@kapsle/module-sdk';
import type { BuiltInstall } from '@kapsle/plugin-stage';

import type { PackageChange, PackageReport } from './package-report.js';

/** What the report of an install is made from. */
export interface InstallReportInput {
  readonly built: BuiltInstall;
  readonly snapshot: ControlSnapshot;
  readonly changes: readonly PackageChange[];
  readonly usedBy: PackageReport['usedBy'];
}

/** The report of a built install (03 §2.5). Its status is `built.check`, not the assembly's. */
export function installReport({ built }: InstallReportInput): PackageReport {
  throw new Error(`NotImplemented: installReport of ${built.installed.name}`);
}
