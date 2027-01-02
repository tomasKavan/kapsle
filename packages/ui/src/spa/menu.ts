import type { LanguageTag, LocalizedText } from '@kapsle/client';
import { resolveText } from '@kapsle/module-sdk';

import type { AppInstances } from '../app-instance.js';
import type { AppEntry } from './app-entry.js';
import type { OpenNotification } from './notifications.js';
import type { OpenCount } from './open-count.js';
import { namespaceOf } from './routes.js';

/** One app, or one instance of a `multi` app. */
export interface MenuItem {
  /** Where it leads: the namespace of its app or instance, a path of the router. */
  readonly to: string;
  readonly label: string;
  /** A name of the bundled icons. */
  readonly icon: string;
  /** The app did not load (34-02-03 §11). */
  readonly isFailed: boolean;
  /** Of the notifications its app or instance raised. Left out when none is open. */
  readonly count?: OpenCount;
}

/** `main` is the first group, which has no heading. */
export type MenuGroupId = 'main' | 'apps' | 'manage' | 'diagnose';

export interface MenuGroup {
  readonly id: MenuGroupId;
  /** Never empty. */
  readonly items: readonly MenuItem[];
}

/** What the main menu is made of. */
export interface MenuSources {
  readonly apps: readonly AppEntry[];
  /** `undefined` until the server gave them: only the `fixed` apps have an item then. */
  readonly instances: AppInstances | undefined;
  /** What `menu.setLabel` set, by namespace. */
  readonly labels: ReadonlyMap<string, LocalizedText>;
  /** The open ones, whoever raised them. */
  readonly notifications: readonly OpenNotification[];
  /** The ids of the apps that did not load. */
  readonly failedApps: ReadonlySet<string>;
  /** The preferred one first. */
  readonly languages: readonly LanguageTag[];
}

/** The apps the host places itself. No plugin package may use such an id (04 §4). */
const PLACED = {
  main: ['overview', 'drivers'],
  manage: ['config', 'plugins', 'access'],
  diagnose: ['logs', 'console'],
} as const satisfies Partial<Record<MenuGroupId, readonly string[]>>;

/** One for each instance; of a `single` app at most one. */
function itemsOf(app: AppEntry, sources: MenuSources): readonly MenuItem[] {
  const { menu, instances: count } = app.app;
  const itemOf = (instanceId: string, label: LocalizedText): MenuItem => {
    const to = namespaceOf(app, instanceId);
    return {
      to,
      label: resolveText(sources.labels.get(to) ?? label, sources.languages),
      icon: menu.icon,
      isFailed: sources.failedApps.has(app.id),
    };
  };
  const label = menu.label ?? app.meta.label;
  if (count === 'fixed') return [itemOf(app.id, label)];

  const own = Object.entries(sources.instances ?? {}).filter(([, it]) => it.app === app.id);
  return count === 'multi'
    ? own.map(([id, instance]) => itemOf(id, instance.label))
    : own.slice(0, 1).map(([id]) => itemOf(id, label));
}

/**
 * The main menu in the order of 34-02-01 §4.1. The host places its own apps by their id; every other
 * app is in `apps`, by label. A group without an item is left out.
 */
export function menuOf(sources: MenuSources): readonly MenuGroup[] {
  const { apps, languages } = sources;
  const placed = (ids: readonly string[]): readonly MenuItem[] =>
    ids.flatMap((id) =>
      apps.filter((app) => app.id === id).flatMap((app) => itemsOf(app, sources)),
    );

  const placedIds = new Set<string>(Object.values(PLACED).flat());
  const byLabel = new Intl.Collator([...languages], { numeric: true });
  const others = apps
    .filter(({ id }) => !placedIds.has(id))
    .flatMap((app) => itemsOf(app, sources))
    .toSorted((a, b) => byLabel.compare(a.label, b.label));

  const groups: readonly MenuGroup[] = [
    { id: 'main', items: placed(PLACED.main) },
    { id: 'apps', items: others },
    { id: 'manage', items: placed(PLACED.manage) },
    { id: 'diagnose', items: placed(PLACED.diagnose) },
  ];
  return groups.filter(({ items }) => items.length > 0);
}

/** The item whose app or instance the path of the router is in: the current one. */
export function itemAt(groups: readonly MenuGroup[], path: string): MenuItem | undefined {
  return groups
    .flatMap(({ items }) => items)
    .find(({ to }) => path === to || path.startsWith(`${to}/`));
}
