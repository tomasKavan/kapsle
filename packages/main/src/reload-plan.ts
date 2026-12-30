import { isDeepStrictEqual } from 'node:util';

import { driverId } from '@kapsle/module-sdk';
import type { DriverId, PluginRegistry } from '@kapsle/module-sdk';

import { deepFreeze } from './deep-freeze.js';
import { KV, type LinkedInstance } from './link-instances.js';
import type { MainConfig } from './main-config.js';

/**
 * One instance in a plan: a driver and an api may share an id. `main.bootstrap` is
 * `apis.bootstrap`; no entry can take that id (03).
 */
export type InstanceKey = `${'drivers' | 'apis'}.${string}`;

/** A config that passed 02 §7 steps 2–5, as a reload compares it. */
export interface ReloadConfig {
  /** Only `bootstrap` moves an instance (02 §7.1). */
  readonly main: MainConfig;
  /** Without the left-out entries, as in `apis`. */
  readonly drivers: Readonly<Record<string, LinkedInstance>>;
  readonly apis: Readonly<Record<string, LinkedInstance>>;
}

/** The links of one instance that a reload closes and opens (05 §10). */
export interface LinkDiff {
  readonly removed: readonly DriverId[];
  readonly added: readonly DriverId[];
}

/** What a reload does with each instance; each is in one bucket only (02 §7.1). */
export interface ReloadPlan {
  /** Not in the new config. */
  readonly removed: readonly InstanceKey[];
  /** `run` or `type` changed, or in `failed`: stopped and spawned again. */
  readonly replaced: readonly InstanceKey[];
  /** `isConfigEqual` true and the same resolved links. */
  readonly unchanged: readonly InstanceKey[];
  /** `isConfigEqual` false. */
  readonly changed: readonly InstanceKey[];
  /** `isConfigEqual` true, resolved links changed. */
  readonly linksOnly: readonly InstanceKey[];
  /** Not in the old config. */
  readonly added: readonly InstanceKey[];
  /** The whole new list of each `added`, `replaced`, `changed` and `linksOnly` instance. */
  readonly links: Readonly<Record<InstanceKey, readonly DriverId[]>>;
  /** Of each `changed` and `linksOnly` instance. */
  readonly linkDiffs: Readonly<Record<InstanceKey, LinkDiff>>;
}

/**
 * Sorts every instance of both configs into the bucket a reload handles it by (02 §7.1, §10.5).
 * Pure: it calls no runner and modifies no input.
 *
 * `main.bootstrap` is there while `enabled` is not `off`. With its instance in `apis` it is
 * compared as any other; without, it is changed when its body or `enabled` differs, and links
 * `main` and `kv`.
 *
 * @param registry not read: every instance already carries its module
 * @param failed the instances whose runner is `failed`
 */
export function computeReloadPlan(
  oldConfig: ReloadConfig,
  newConfig: ReloadConfig,
  registry: PluginRegistry,
  failed: ReadonlySet<InstanceKey>,
): ReloadPlan {
  // part of the signature of 02 §10.5, with nothing to look up
  // eslint-disable-next-line @typescript-eslint/no-meaningless-void-operator
  void registry;
  const before = planned(oldConfig);
  const after = planned(newConfig);
  const buckets: Record<Bucket, InstanceKey[]> = {
    removed: [...before.keys()].filter((key) => !after.has(key)),
    replaced: [],
    unchanged: [],
    changed: [],
    linksOnly: [],
    added: [],
  };
  const links: Record<InstanceKey, readonly DriverId[]> = {};
  const linkDiffs: Record<InstanceKey, LinkDiff> = {};

  for (const [key, next] of after) {
    const prev = before.get(key);
    const bucket = bucketOf(prev, next, failed.has(key));
    buckets[bucket].push(key);
    if (bucket === 'unchanged') continue;
    links[key] = next.links;
    if (prev && (bucket === 'changed' || bucket === 'linksOnly')) {
      linkDiffs[key] = diffLinks(prev.links, next.links);
    }
  }
  return deepFreeze({ ...buckets, links, linkDiffs });
}

type Bucket = 'removed' | 'replaced' | 'unchanged' | 'changed' | 'linksOnly' | 'added';

/** What a reload compares of one instance. */
interface Planned {
  readonly type: string;
  readonly run: string;
  readonly config: unknown;
  readonly links: readonly DriverId[];
  isConfigEqual(prev: unknown, next: unknown): boolean;
}

function planned({ main, drivers, apis }: ReloadConfig): ReadonlyMap<InstanceKey, Planned> {
  const result = new Map<InstanceKey, Planned>();
  for (const [section, instances] of [
    ['drivers', drivers],
    ['apis', apis],
  ] as const) {
    for (const [id, { type, run, config, links, module }] of Object.entries(instances)) {
      result.set(`${section}.${id}`, {
        type,
        run,
        config,
        links,
        isConfigEqual: (prev, next) => module.isConfigEqual(prev, next),
      });
    }
  }
  const { bootstrap } = main;
  // without its instance in `apis`, the written keys stand for it
  if (!result.has('apis.bootstrap') && bootstrap !== undefined && bootstrap.enabled !== 'off') {
    result.set('apis.bootstrap', {
      // it has no entry, so neither `type` nor `run` can change
      type: 'bootstrap',
      run: 'worker_thread',
      config: bootstrap,
      links: [driverId('main'), KV],
      isConfigEqual: isDeepStrictEqual,
    });
  }
  return result;
}

/** `failed`, `run` and `type` go before the config and the links (02 §7.1). */
function bucketOf(prev: Planned | undefined, next: Planned, failed: boolean): Bucket {
  if (prev === undefined) return 'added';
  if (failed || prev.type !== next.type || prev.run !== next.run) return 'replaced';
  if (!next.isConfigEqual(prev.config, next.config)) return 'changed';
  const { removed, added } = diffLinks(prev.links, next.links);
  return removed.length + added.length === 0 ? 'unchanged' : 'linksOnly';
}

function diffLinks(prev: readonly DriverId[], next: readonly DriverId[]): LinkDiff {
  return {
    removed: prev.filter((id) => !next.includes(id)),
    added: next.filter((id) => !prev.includes(id)),
  };
}
