import { Values, type ValueType } from '@kapsle/module-sdk';

import { packageStatusValue, pluginStatusValue } from './package-status-values.js';

// The arguments and results of the package methods (03 §2.4, §2.5).

/** `{ source: PackageSource }`; `toPackageSource` checks that exactly one member is there. */
export const packageSourceValue: ValueType<unknown> = Values.struct({
  source: Values.struct({
    npm: Values.optional(
      Values.struct({
        name: Values.string(),
        version: Values.optional(Values.string()),
        integrity: Values.optional(Values.string()),
      }),
    ),
    tarball: Values.optional(Values.bytes()),
  }),
});

const changesValue = Values.array(
  Values.struct({
    name: Values.string(),
    from: Values.optional(Values.string()),
    to: Values.optional(Values.string()),
  }),
);

/** `PackageReport`. */
export const packageReportValue: ValueType<unknown> = Values.struct({
  name: Values.string(),
  version: Values.string(),
  publisher: Values.optional(Values.string()),
  integrity: Values.string(),
  requires: Values.record(Values.struct({ range: Values.string(), met: Values.bool() })),
  status: packageStatusValue,
  detail: Values.optional(Values.string()),
  plugins: Values.array(
    Values.struct({
      kind: Values.string(),
      id: Values.string(),
      status: pluginStatusValue,
      detail: Values.optional(Values.string()),
    }),
  ),
  changes: changesValue,
  usedBy: Values.array(Values.string()),
});

/** `StagedChanges`. */
export const stagedChangesValue: ValueType<unknown> = Values.struct({
  changes: changesValue,
  usedBy: Values.array(Values.string()),
});

/** `{ name }`: the package to remove, enable or disable. */
export const packageNameValue: ValueType<{ readonly name: string }> = Values.struct({
  name: Values.string(),
});
