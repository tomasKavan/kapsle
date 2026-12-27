import { driverId } from '@kapsle/module-sdk';
import type { DriverId, Issue } from '@kapsle/module-sdk';

import type { CheckedInstance, InstanceCheck } from './check-instances.js';
import { deepFreeze } from './deep-freeze.js';
import { ruleIssue } from './rule-issue.js';

/** The store every other instance links (02 §5). */
export const KV: DriverId = driverId('kv');

/** An instance with its resolved links (05 §9). */
export interface LinkedInstance extends CheckedInstance {
  /** Each driver once, `'*'` expanded, `kv` added. */
  readonly links: readonly DriverId[];
}

/** The link topology. `issues` are those of the check and of this step. */
export type InstanceLinks =
  | {
      readonly ok: true;
      readonly drivers: Readonly<Record<string, LinkedInstance>>;
      readonly apis: Readonly<Record<string, LinkedInstance>>;
      /** The links of the `main` driver, which no file has. */
      readonly mainDriverLinks: readonly DriverId[];
      readonly issues: readonly Issue[];
    }
  /** A static entry has an issue: fatal (02 §7). */
  | { readonly ok: false; readonly issues: readonly Issue[] };

/**
 * Builds and validates the links of every instance (02 §5, §7 step 5, 05 §9): `'*'` is every
 * driver that is not left out, without `main`, every instance but `kv` links `kv`, and `main` is a valid target.
 *
 * A dynamic entry with an issue is left out. A link to a left-out driver is no issue for a dynamic
 * entry and one for a static entry. Path `[section, id]`, code `rule`:
 * - `unknown-link`: a driver that is neither `main` nor among the drivers
 * - `cycle`: each entry on it
 */
export function linkInstances(checked: Extract<InstanceCheck, { ok: true }>): InstanceLinks {
  const all = Object.keys(checked.drivers);
  const drivers = Object.entries(checked.drivers).map(([id, instance]) =>
    link(id, instance, id === KV ? [] : [...instance.declaredLinks, KV]),
  );
  const written = new Set(['main', ...all, ...checked.leftOutDrivers]);
  const graph = new Map<string, readonly string[]>(drivers.map(([id, { links }]) => [id, links]));
  // only a driver can be linked, so only a driver can be on a cycle
  const cyclic = new Set(all.filter((id) => isOnCycle(id, graph)));
  const broken = new Set(
    drivers
      .filter(([id, { links }]) => cyclic.has(id) || links.some((to) => !written.has(to)))
      .filter(([, { source }]) => source === 'dynamic')
      .map(([id]) => id),
  );
  const kept = all.filter((id) => !broken.has(id));
  const delivered = new Set(['main', ...kept]);
  // `'*'` is built from the drivers left after steps 4 and 5, so it never names a left-out one
  const apis = Object.entries(checked.apis).map(([id, instance]) => {
    const named = instance.drivers.flatMap((name) => (name === '*' ? kept : [name])).map(driverId);
    return link(id, instance, [...named, ...instance.declaredLinks, KV]);
  });

  const issues: Issue[] = [];
  const accept = (section: 'drivers' | 'apis', entries: readonly [string, LinkedInstance][]) =>
    entries.filter(([id, { links, source }]) => {
      // a dynamic entry keeps a link to a left-out driver, which stays down; a static one is fatal
      const usable = source === 'dynamic' ? written : delivered;
      const found = links
        .filter((to) => !usable.has(to))
        .map((to) =>
          ruleIssue([section, id], 'unknown-link', `There is no driver \`${to}\` to link`),
        );
      if (section === 'drivers' && cyclic.has(id)) {
        found.push(ruleIssue([section, id], 'cycle', 'The links of this driver form a cycle'));
      }
      issues.push(...found);
      return found.length === 0;
    });
  const acceptedDrivers = accept('drivers', drivers);
  const acceptedApis = accept('apis', apis);

  const accepted = new Set([...acceptedDrivers, ...acceptedApis]);
  const fatal = [...drivers, ...apis].some(
    (entry) => entry[1].source !== 'dynamic' && !accepted.has(entry),
  );

  const allIssues = deepFreeze([...checked.issues, ...issues]);
  if (fatal) return Object.freeze({ ok: false, issues: allIssues });
  return Object.freeze({
    ok: true,
    drivers: Object.freeze(Object.fromEntries(acceptedDrivers)),
    apis: Object.freeze(Object.fromEntries(acceptedApis)),
    mainDriverLinks: Object.freeze([KV]),
    issues: allIssues,
  });
}

/**
 * The private links of an api (05 §4): what its config declares and its `drivers:` does not hold,
 * never `kv`. `'*'` is every key of `drivers`, those of the linked config, but `main`.
 */
export function privateLinks(
  { drivers: named, declaredLinks }: LinkedInstance,
  drivers: Readonly<Record<string, LinkedInstance>>,
): readonly DriverId[] {
  const all = Object.keys(drivers).filter((id) => id !== 'main');
  const held = new Set(named.flatMap((name) => (name === '*' ? all : [name])));
  return [...new Set(declaredLinks.filter((to) => to !== KV && !held.has(to)))];
}

function link(
  id: string,
  instance: CheckedInstance,
  links: readonly DriverId[],
): [string, LinkedInstance] {
  return [id, Object.freeze({ ...instance, links: Object.freeze([...new Set(links)]) })];
}

function isOnCycle(start: string, graph: ReadonlyMap<string, readonly string[]>): boolean {
  const reached = new Set(graph.get(start));
  // a Set visits what is added while it is iterated
  for (const id of reached) {
    for (const next of graph.get(id) ?? []) reached.add(next);
  }
  return reached.has(start);
}
