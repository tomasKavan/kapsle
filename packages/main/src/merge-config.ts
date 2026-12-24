import type { Issue, Value } from '@kapsle/module-sdk';

import { checkSkeleton } from './check-skeleton.js';
import { deepFreeze } from './deep-freeze.js';
import type { ApiEntry, DriverEntry } from './instance-entry.js';
import type { MainConfig } from './main-config.js';
import { isMapping } from './mapping.js';
import type { ConfigContents } from './read-config.js';
import { ruleIssue } from './rule-issue.js';

/** Where a merged entry comes from; `builtin` is one that no file has (02 §5). */
export type EntrySource = 'static' | 'dynamic' | 'builtin';

/** The one config the rest of `main` works with (02 §4). */
export type MergedConfig =
  | {
      readonly ok: true;
      readonly main: MainConfig;
      /** The dynamic file's; 0 without one. */
      readonly revision: number;
      /** Always holds `kv` (02 §5). */
      readonly drivers: Readonly<Record<string, DriverEntry & { readonly source: EntrySource }>>;
      readonly apis: Readonly<Record<string, ApiEntry & { readonly source: EntrySource }>>;
      /** Ids of the dynamic file's drivers that are left out: a link to one stays (02 §7). */
      readonly leftOutDrivers: readonly string[];
      /** Of the dynamic file only: what is left out, and why (02 §7). */
      readonly issues: readonly Issue[];
    }
  /** The static file has an issue: fatal. `issues` holds those of both files. */
  | { readonly ok: false; readonly issues: readonly Issue[] };

/** The `kv` entry when the static file has none (02 §5). */
const DEFAULT_KV: DriverEntry & { readonly source: EntrySource } = {
  type: 'kv-store',
  run: 'worker_thread',
  body: {},
  source: 'builtin',
};

/** Looks at the ids as written, so a bad static entry still takes its id. */
function idCollisions(staticContent: Value, dynamicContent: Value): Issue[] {
  return ['drivers', 'apis'].flatMap((section) => {
    const fixed = isMapping(staticContent) ? staticContent[section] : undefined;
    const added = isMapping(dynamicContent) ? dynamicContent[section] : undefined;
    if (!isMapping(fixed) || !isMapping(added)) return [];
    // a dynamic `kv` is `reserved-id` already (02 §5)
    const both = Object.keys(added).filter((id) => id !== 'kv' && Object.hasOwn(fixed, id));
    return both.map((id) =>
      ruleIssue([section, id], 'id-collision', `The static file also has the id \`${id}\``),
    );
  });
}

/** The ids under `drivers:` as written, those of bad entries too. */
function driverIds(content: Value): string[] {
  const drivers = isMapping(content) ? content['drivers'] : undefined;
  return isMapping(drivers) ? Object.keys(drivers) : [];
}

function from<E>(
  source: EntrySource,
  entries: Readonly<Record<string, E>>,
): Record<string, E & { readonly source: EntrySource }> {
  return Object.fromEntries(
    Object.entries(entries).map(([id, entry]) => [id, { ...entry, source }]),
  );
}

/**
 * Checks the skeleton of both files and merges them by id, `drivers:` and `apis:` each, adding
 * the default `kv` entry (02 §4, §5).
 *
 * An id in both files leaves the dynamic entry out: `rule` `id-collision`, path `[section, id]`.
 */
export function mergeConfig(contents: ConfigContents): MergedConfig {
  const { staticContent, dynamic } = contents;
  const fixed = checkSkeleton(staticContent, 'static');
  const added = dynamic.state === 'read' ? checkSkeleton(dynamic.content, 'dynamic') : undefined;
  const issues = [
    ...(dynamic.state === 'unparsable' ? [dynamic.issue] : []),
    ...(added?.issues ?? []),
    ...(dynamic.state === 'read' ? idCollisions(staticContent, dynamic.content) : []),
  ];
  if (fixed.issues.length > 0) {
    return deepFreeze({ ok: false, issues: [...fixed.issues, ...issues] });
  }

  // Without static issues `fixed` holds every static id, so spreading it last drops the collisions.
  const drivers = {
    kv: DEFAULT_KV,
    ...from('dynamic', added?.drivers ?? {}),
    ...from('static', fixed.drivers),
  };
  const written = dynamic.state === 'read' ? driverIds(dynamic.content) : [];
  return deepFreeze({
    ok: true,
    main: fixed.main,
    revision: added?.revision ?? 0,
    drivers,
    apis: { ...from('dynamic', added?.apis ?? {}), ...from('static', fixed.apis) },
    leftOutDrivers: written.filter((id) => !Object.hasOwn(drivers, id)),
    issues,
  });
}
