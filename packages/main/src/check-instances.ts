import { isModuleDescriptor } from '@kapsle/module-sdk';
import type {
  DriverId,
  Issue,
  Logger,
  ModuleDescriptor,
  PluginRegistry,
  Value,
} from '@kapsle/module-sdk';

import { checkPlugin, loadPlugin } from './check-plugin.js';
import { deepFreeze } from './deep-freeze.js';
import type { ApiEntry, DriverEntry } from './instance-entry.js';
import type { EntrySource, MergedConfig } from './merge-config.js';
import type { Placement } from './placement.js';
import { resolveSecrets } from './resolve-secrets.js';
import { ruleIssue } from './rule-issue.js';
import type { Secrets } from './secrets.js';

/** An entry whose module accepts its body (02 §7 step 4). */
export interface CheckedInstance {
  readonly type: string;
  readonly run: Placement;
  readonly source: EntrySource;
  readonly module: ModuleDescriptor<unknown>;
  /** As written, each secret ref replaced by its value: what crosses to the instance (02 §6). */
  readonly body: Readonly<Record<string, Value>>;
  /** `body` decoded by `module.config`. */
  readonly config: unknown;
  /** An api's `drivers:` as written, `'*'` not expanded; empty for a driver. */
  readonly drivers: readonly string[];
  /** The module's `declaredLinks` and those of its nested plugins (04 §8). */
  readonly declaredLinks: readonly DriverId[];
  /** The module's `declaredResources` and those of its nested plugins (02 §9). */
  readonly resources: readonly string[];
}

/** What step 4 works on. */
export interface CheckInstancesInput {
  readonly config: Extract<MergedConfig, { ok: true }>;
  /** Resolves `type` as kind `driver` or `api`, and every `Values.plugin`. */
  readonly registry: PluginRegistry;
  /** Gets the resource warnings. */
  readonly log: Logger;
  /** A ref with no value here for its entry is `sensitive-missing` (03 §4); left out, none has. */
  readonly secrets?: Secrets;
}

/** `issues` are those of `config` and of this step. */
export type InstanceCheck =
  | {
      readonly ok: true;
      /** Only the entries without an issue, as in `apis`. */
      readonly drivers: Readonly<Record<string, CheckedInstance>>;
      readonly apis: Readonly<Record<string, CheckedInstance>>;
      /** Those of `config`, and the dynamic drivers left out here. */
      readonly leftOutDrivers: readonly string[];
      readonly issues: readonly Issue[];
    }
  /** A static or built-in entry has an issue: fatal (02 §7). */
  | { readonly ok: false; readonly issues: readonly Issue[] };

/**
 * Resolves the `type` of every instance, then checks and decodes its body and runs `rules`,
 * nested `Values.plugin` included (02 §7 step 4, 04 §8). A dynamic entry with an issue is left out.
 *
 * Two instances declaring one resource log one `warn` with the fields `resource` and `instances`,
 * the ids (02 §9).
 *
 * Paths start at `['drivers' | 'apis', id]`; those of a nested plugin continue the ref's:
 * `[…ref, 'config', …]`. Codes are those of 06 §5, the module's own `rules`, and:
 * - `rule` `unknown-type`: no such plugin, path `[section, id, 'type']`; nested, `[…ref, 'use']`
 * - `rule` `load-failed`: the plugin cannot be used, the same paths
 * - `rule` `serial-needs-process`: `run: worker_thread` written with a `serial:` resource, path
 *   `[section, id, 'run']` (02 §9)
 *
 * A `serial:` resource with `runLeftOut` makes `run` of the instance `child_process` (02 §9).
 */
export async function checkInstances(input: CheckInstancesInput): Promise<InstanceCheck> {
  const { config, registry, log, secrets = {} } = input;
  const drivers = await checkSection('drivers', config.drivers, registry, secrets);
  const apis = await checkSection('apis', config.apis, registry, secrets);
  const issues = deepFreeze([...config.issues, ...drivers.issues, ...apis.issues]);
  if (drivers.fatal || apis.fatal) return Object.freeze({ ok: false, issues });

  warnShared([...drivers.accepted, ...apis.accepted], log);
  return Object.freeze({
    ok: true,
    drivers: Object.freeze(Object.fromEntries(drivers.accepted)),
    apis: Object.freeze(Object.fromEntries(apis.accepted)),
    leftOutDrivers: Object.freeze([...config.leftOutDrivers, ...drivers.leftOut]),
    issues,
  });
}

type Section = 'drivers' | 'apis';

type Entry = (DriverEntry | ApiEntry) & { readonly source: EntrySource };

async function checkSection(
  section: Section,
  entries: Readonly<Record<string, Entry>>,
  registry: PluginRegistry,
  secrets: Secrets,
) {
  const accepted: [string, CheckedInstance][] = [];
  const leftOut: string[] = [];
  const issues: Issue[] = [];
  let fatal = false;
  for (const [id, entry] of Object.entries(entries)) {
    const checked = await checkEntry(section, id, entry, registry, secrets);
    if (checked.ok) {
      accepted.push([id, checked.instance]);
    } else {
      issues.push(...checked.issues);
      leftOut.push(id);
      fatal ||= entry.source !== 'dynamic';
    }
  }
  return { accepted, leftOut, issues, fatal };
}

async function checkEntry(
  section: Section,
  id: string,
  entry: Entry,
  registry: PluginRegistry,
  secrets: Secrets,
): Promise<
  | { readonly ok: true; readonly instance: CheckedInstance }
  | { readonly ok: false; readonly issues: readonly Issue[] }
> {
  const { type, run, runLeftOut, source } = entry;
  const kind = section === 'apis' ? 'api' : 'driver';
  const at = [section, id];
  const loaded = await loadPlugin(registry, kind, type, [...at, 'type']);
  if (!loaded.ok) return { ok: false, issues: [loaded.issue] };
  const module = loaded.plugin;
  // the guard of the `driver` and `api` kinds has run, so this only narrows (02 §6)
  if (!isModuleDescriptor(module)) throw new Error(`${kind} ${type}: not a ModuleDescriptor`);
  const { schema } = module.config;
  const resolved = await resolveSecrets(`${kind}s.${id}`, schema, entry.body, secrets, registry);
  const { body } = resolved;
  const checked = await checkPlugin(module, body, at, registry, resolved.issues.length === 0);
  const { config, declaredLinks, resources } = checked;
  const issues = [...checked.issues, ...resolved.issues];
  // a serial line works only in a process of its own (02 §9)
  const serial = resources.some((resource) => resource.startsWith('serial:'));
  if (serial && !runLeftOut && run === 'worker_thread') {
    const message = 'A serial line needs `run: child_process`';
    issues.push(ruleIssue([...at, 'run'], 'serial-needs-process', message));
  }
  if (issues.length > 0) return { ok: false, issues };

  const instance: CheckedInstance = Object.freeze({
    type,
    run: serial && runLeftOut ? 'child_process' : run,
    source,
    module,
    body,
    config,
    drivers: 'drivers' in entry ? entry.drivers : Object.freeze([]),
    declaredLinks: Object.freeze([...new Set(declaredLinks)]),
    resources: Object.freeze([...new Set(resources)]),
  });
  return { ok: true, instance };
}

/** `main` only warns: avoiding a collision is the administrator's (02 §9). */
function warnShared(instances: readonly (readonly [string, CheckedInstance])[], log: Logger): void {
  const users = new Map<string, string[]>();
  for (const [id, { resources }] of instances) {
    for (const resource of resources) users.set(resource, [...(users.get(resource) ?? []), id]);
  }
  for (const [resource, ids] of users) {
    if (ids.length > 1) {
      log.warn('instances declare the same resource', { resource, instances: ids });
    }
  }
}
