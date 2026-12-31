import { unmetRequirement, type Assembly, type ControlSnapshot } from '@kapsle/module-sdk';
import type { BuiltInstall } from '@kapsle/plugin-stage';

import { pluginState } from './package-info.js';
import type { PackageChange, PackageReport } from './package-report.js';

/** What the report of an install is made from. */
export interface InstallReportInput {
  readonly built: BuiltInstall;
  readonly snapshot: ControlSnapshot;
  readonly changes: readonly PackageChange[];
  readonly usedBy: PackageReport['usedBy'];
}

function requirements(
  requires: Readonly<Record<string, string>>,
  { packages }: Assembly,
  kapsleVersion: string,
): PackageReport['requires'] {
  const versions = new Map(
    packages
      .filter(({ status }) => status === 'active')
      .map(({ name, version }) => [name, version] as const),
  );
  return Object.fromEntries(
    Object.entries(requires).map(([name, range]) => {
      const met = unmetRequirement({ [name]: range }, kapsleVersion, versions) === undefined;
      return [name, { range, met }];
    }),
  );
}

/** The report of a built install (03 §2.5). Its status is `built.check`, not the assembly's. */
export function installReport(input: InstallReportInput): PackageReport {
  const { built, snapshot, changes, usedBy } = input;
  const { assembly, installed, check } = built;
  // not there without a `kapsle` key
  const pkg = assembly.packages.find(
    ({ name, source }) => source === 'user' && name === installed.name,
  );
  // no worker has resolved a plugin of a package that is not there yet
  const plugins = { assembly, resolutionOf: () => undefined };
  return {
    ...installed,
    requires: requirements(pkg?.requires ?? {}, assembly, snapshot.plugins.kapsleVersion),
    ...check,
    plugins:
      pkg?.contributes.map(({ kind, id }) => ({
        kind,
        id,
        ...pluginState(plugins, pkg, { kind, id }),
      })) ?? [],
    changes,
    usedBy,
  };
}
