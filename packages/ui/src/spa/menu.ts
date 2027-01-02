import type { LanguageTag, LocalizedText } from '@kapsle/client';

import type { AppInstances } from '../app-instance.js';
import type { AppEntry } from './app-entry.js';

/** One app, or one instance of a `multi` app. */
export interface MenuItem {
  /** Where it leads: the namespace of its app or instance, a path of the router. */
  readonly to: string;
  readonly label: string;
  /** A name of the bundled icons. */
  readonly icon: string;
  /** The app did not load (34-02-03 §11). */
  readonly isFailed: boolean;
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
  /** The ids of the apps that did not load. */
  readonly failedApps: ReadonlySet<string>;
  /** The preferred one first. */
  readonly languages: readonly LanguageTag[];
}

/**
 * The main menu in the order of 34-02-01 §4.1. The host places its own apps by their id; every other
 * app is in `apps`, by label. A group without an item is left out.
 */
export function menuOf(sources: MenuSources): readonly MenuGroup[] {
  throw new Error(`NotImplemented: menuOf ${String(sources.apps.length)} apps`);
}

/** The item whose app or instance the path of the router is in: the current one. */
export function itemAt(groups: readonly MenuGroup[], path: string): MenuItem | undefined {
  throw new Error(`NotImplemented: itemAt ${path} of ${String(groups.length)} groups`);
}
