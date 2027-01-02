import type { AppHost, AppRoute } from '@kapsle/ui-sdk';

import type { AppInstance, AppInstances } from '../app-instance.js';
import type { AppEntry } from './app-entry.js';

/** What a path below `/apps/` opens (34-02-03 §9). Only a `view` mounts a view of the app. */
export type OpenedApp =
  | {
      readonly kind: 'view';
      readonly app: AppEntry;
      readonly instance: AppHost['instance'];
      readonly namespace: string;
    }
  /** The instance has `issues` (34-02-03 §10.1). */
  | {
      readonly kind: 'broken-instance';
      readonly app: AppEntry;
      readonly id: string;
      readonly instance: AppInstance;
    }
  /** `id` is what the path of a `multi` app names, if anything. */
  | { readonly kind: 'no-instance'; readonly app: AppEntry; readonly id?: string }
  /** The instances have not come yet. Never for a `fixed` app. */
  | { readonly kind: 'waiting'; readonly app: AppEntry }
  | { readonly kind: 'unknown-app'; readonly appId: string };

/**
 * A `fixed` app is one instance: its id is the app's, its label `meta.label`, its config `null`.
 *
 * @param path of the router: `/apps/acme.solar-board/roof/history`
 * @param instances `undefined` until the server gave them
 */
export function openApp(
  path: string,
  apps: readonly AppEntry[],
  instances: AppInstances | undefined,
): OpenedApp {
  throw new Error(
    `NotImplemented: openApp ${path} of ${String(apps.length)} apps, ${typeof instances}`,
  );
}

/** A path of the router: `/apps/<appId>`, of a `multi` app `/apps/<appId>/<instance>`. */
export function namespaceOf(app: AppEntry, instanceId: string): string {
  throw new Error(`NotImplemented: namespaceOf ${app.id} ${instanceId}`);
}

/** Where `nav.to(path)` goes: always in `namespace`, also for `..`, `/logs` and a full URL. */
export function pathInside(namespace: string, path: string): string {
  throw new Error(`NotImplemented: pathInside ${namespace} ${path}`);
}

/**
 * The routes of an app as children of `namespace`. The router keeps one route per name, so each
 * `name` gets the namespace in front: two instances of an app do not mix.
 */
export function routesIn(namespace: string, routes: readonly AppRoute[]): readonly AppRoute[] {
  throw new Error(`NotImplemented: routesIn ${namespace} of ${String(routes.length)}`);
}
