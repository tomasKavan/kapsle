import { Values, type ValueType } from '@kapsle/module-sdk';

/** `PackageStatus` (04 §7). */
export const packageStatusValue: ValueType<string> = Values.string({
  enumValues: ['active', 'disabled', 'invalid', 'conflict', 'incompatible'],
});

/** `PluginStatus` (04 §7). */
export const pluginStatusValue: ValueType<string> = Values.string({
  enumValues: ['unresolved', 'ok', 'load-failed', 'unknown-kind'],
});
