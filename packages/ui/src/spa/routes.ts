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
  const [, , appId = '', inPath = ''] = path.replace(/[?#].*$/s, '').split('/');
  const app = apps.find(({ id }) => id === appId);
  if (app === undefined) return { kind: 'unknown-app', appId };

  const view = (instance: AppHost['instance']): OpenedApp => ({
    kind: 'view',
    app,
    instance,
    namespace: namespaceOf(app, instance.id),
  });
  const count = app.app.instances;
  if (count === 'fixed') return view({ id: app.id, label: app.meta.label, config: null });
  if (instances === undefined) return { kind: 'waiting', app };

  const found = Object.entries(instances).find(
    ([id, instance]) => instance.app === app.id && (count === 'single' || id === inPath),
  );
  if (found === undefined) {
    const isNamed = count === 'multi' && inPath !== '';
    return { kind: 'no-instance', app, ...(isNamed ? { id: inPath } : {}) };
  }
  const [id, instance] = found;
  if (instance.issues !== undefined) return { kind: 'broken-instance', app, id, instance };
  return view({ id, label: instance.label, config: instance.config });
}

/** A path of the router: `/apps/<appId>`, of a `multi` app `/apps/<appId>/<instance>`. */
export function namespaceOf(app: AppEntry, instanceId: string): string {
  return app.app.instances === 'multi' ? `/apps/${app.id}/${instanceId}` : `/apps/${app.id}`;
}

/** Where `nav.to(path)` goes: always in `namespace`, also for `..`, `/logs` and a full URL. */
export function pathInside(namespace: string, path: string): string {
  // `URL` resolves `..` in every spelling a browser knows and stops at the root, which stands for
  // the namespace here
  const { pathname, search, hash } = new URL(`http://namespace/${path}`);
  const inside = pathname.replace(/\/{2,}/g, '/');
  return `${namespace}${inside === '/' ? '' : inside}${search}${hash}`;
}

/**
 * The routes of an app as children of `namespace`. The router keeps one route per name, so each
 * `name` gets the namespace in front: two instances of an app do not mix.
 */
export function routesIn(namespace: string, routes: readonly AppRoute[]): readonly AppRoute[] {
  return routes.map((route) => ({
    ...route,
    ...(route.name === undefined ? {} : { name: `${namespace}/${route.name}` }),
    ...(route.children === undefined ? {} : { children: routesIn(namespace, route.children) }),
  }));
}
