import type { ShallowRef } from 'vue';

import type { AppEntry } from './app-entry.js';
import type { Inspector } from './start.js';

/** An app whose routes are in the router, or why they are not. */
export type MountedApp = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** The apps the page opened, by namespace: `/apps/acme.solar-board/roof` (34-02-03 §9). */
export interface MountedApps {
  /** `undefined` until the Inspector started. */
  readonly inspector: Readonly<ShallowRef<Inspector | undefined>>;
  /** Reactive. `undefined` until {@link mount} is done. */
  get(namespace: string): MountedApp | undefined;
  /** Imports the app and adds its routes, once per namespace. Never rejects. */
  mount(app: AppEntry, namespace: string): Promise<void>;
}
