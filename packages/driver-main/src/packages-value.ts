import { Values, type ValueType } from '@kapsle/module-sdk';

const pluginInfo = Values.struct({
  kind: Values.string(),
  id: Values.string(),
  label: Values.optional(Values.text()),
  status: Values.string({ enumValues: ['unresolved', 'ok', 'load-failed', 'unknown-kind'] }),
  detail: Values.optional(Values.string()),
  keptOutside: Values.optional(Values.bool()),
});

const packageInfo = Values.struct({
  name: Values.string(),
  version: Values.string(),
  source: Values.string({ enumValues: ['builtin', 'system', 'user'] }),
  status: Values.string({
    enumValues: ['active', 'disabled', 'invalid', 'conflict', 'incompatible'],
  }),
  detail: Values.optional(Values.string()),
  pending: Values.optional(
    Values.string({ enumValues: ['install', 'update', 'remove', 'enable', 'disable'] }),
  ),
  next: Values.optional(Values.string()),
  requires: Values.record(Values.string()),
  defines: Values.array(
    Values.struct({ kind: Values.string(), label: Values.optional(Values.text()) }),
  ),
  usedBy: Values.array(Values.string()),
  plugins: Values.array(pluginInfo),
});

/** `PackagesReading` as it is declared (03 §2.3). */
export const packagesValue: ValueType<unknown> = Values.struct({
  pending: Values.bool(),
  hasPrevious: Values.bool(),
  locked: Values.bool(),
  declared: Values.optional(Values.record(Values.string())),
  list: Values.array(packageInfo),
});
