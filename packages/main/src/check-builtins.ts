import type { Issue, PluginRegistry } from '@kapsle/module-sdk';

import type { LinkedInstance } from './link-instances.js';
import type { MainConfig } from './main-config.js';

/** The instances no config file has (03 §2.1, §6.1), both with source `builtin`. */
export interface Builtins {
  /** The `main` driver: `drivers.main`, links `kv`. */
  readonly main: LinkedInstance;
  /** `apis.bootstrap`, links `main` and `kv`; absent while `main.bootstrap.enabled` is not set or `off`. */
  readonly bootstrap?: LinkedInstance;
}

/** `ok: false` is fatal at startup and rejects a reload (02 §7, §7.1). */
export type BuiltinCheck =
  ({ readonly ok: true } & Builtins) | { readonly ok: false; readonly issues: readonly Issue[] };

/**
 * Steps 3–5 of 02 §7 for the built-in instances. The config of `bootstrap` is `main.bootstrap`,
 * `enabled` included. Its issues have paths that start at `['main', 'bootstrap']`, among them
 * `rule` `bootstrap-needs-dynamic` when `dynamicConfig` is off (03 §2.4).
 */
export function checkBuiltins(main: MainConfig, registry: PluginRegistry): Promise<BuiltinCheck> {
  const given = `${String(main.dynamicConfig)}, ${typeof registry}`;
  throw new Error(`NotImplemented: checkBuiltins(${given})`);
}
