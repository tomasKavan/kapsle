import { driverId, isModuleDescriptor } from '@kapsle/module-sdk';
import type { DriverId, Issue, PluginRegistry, Value } from '@kapsle/module-sdk';

import { checkPlugin, loadPlugin } from './check-plugin.js';
import { KV, type LinkedInstance } from './link-instances.js';
import type { MainConfig } from './main-config.js';
import { ruleIssue } from './rule-issue.js';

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
export async function checkBuiltins(
  main: MainConfig,
  registry: PluginRegistry,
): Promise<BuiltinCheck> {
  const driver = await checkBuiltin(registry, {
    kind: 'driver',
    id: 'main',
    body: {},
    at: ['drivers', 'main'],
    drivers: [],
    links: [KV],
  });
  const { bootstrap } = main;
  if (bootstrap === undefined || bootstrap.enabled === 'off') {
    return driver.ok ? { ok: true, main: driver.instance } : driver;
  }

  const at = ['main', 'bootstrap'];
  const api = await checkBuiltin(registry, {
    kind: 'api',
    id: 'bootstrap',
    body: { ...bootstrap.body, enabled: bootstrap.enabled },
    at,
    drivers: ['main'],
    links: [driverId('main'), KV],
  });
  const needs = main.dynamicConfig
    ? []
    : [ruleIssue(at, 'bootstrap-needs-dynamic', '`bootstrap` needs `dynamicConfig: true`')];
  if (driver.ok && api.ok && needs.length === 0) {
    return { ok: true, main: driver.instance, bootstrap: api.instance };
  }
  const issues = [...(driver.ok ? [] : driver.issues), ...(api.ok ? [] : api.issues), ...needs];
  return { ok: false, issues };
}

interface Builtin {
  readonly kind: 'driver' | 'api';
  /** Also its `type`. */
  readonly id: string;
  readonly body: Readonly<Record<string, Value>>;
  /** Where the issues of `body` are. */
  readonly at: Issue['path'];
  readonly drivers: readonly string[];
  readonly links: readonly DriverId[];
}

async function checkBuiltin(
  registry: PluginRegistry,
  { kind, id, body, at, drivers, links }: Builtin,
): Promise<
  | { readonly ok: true; readonly instance: LinkedInstance }
  | { readonly ok: false; readonly issues: readonly Issue[] }
> {
  const loaded = await loadPlugin(registry, kind, id, at);
  if (!loaded.ok) return { ok: false, issues: [loaded.issue] };
  const module = loaded.plugin;
  // the guard of the `driver` and `api` kinds has run, so this only narrows (02 §6)
  if (!isModuleDescriptor(module)) throw new Error(`${kind} ${id}: not a ModuleDescriptor`);
  const { config, issues } = await checkPlugin(module, body, at, registry);
  if (issues.length > 0) return { ok: false, issues };
  const instance: LinkedInstance = Object.freeze({
    type: id,
    run: 'worker_thread',
    source: 'builtin',
    module,
    body,
    config,
    drivers,
    declaredLinks: [],
    resources: [],
    links,
  });
  return { ok: true, instance };
}
