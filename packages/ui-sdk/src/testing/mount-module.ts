import { createApp, h, resolveComponent } from 'vue';
import { createMemoryHistory, createRouter, RouterView, type RouteRecordRaw } from 'vue-router';

import type { AppRoute } from '../app-route.js';
import type { InspectorHost } from '../inspector-host.js';
import { provideInspector } from '../provide-inspector.js';
import { provideNuxtUi } from '../provide-nuxt-ui.js';

/** Where and with what {@link mountModule} mounts a view. */
export interface MountModuleOptions {
  /** What `useInspector()` returns in the view: a `FakeAppHost` or a `FakeDriverHost`. */
  readonly host: InspectorHost;
  /** Which view: a path as the routes of the module have it. Left out: `''`. */
  readonly path?: string;
  /** An element of the page. */
  readonly into: Element;
}

/** A view on the page. */
export interface MountedModule {
  /** Removes the view; its `onUnmounted` hooks run. */
  unmount(): void;
}

const recordsOf = (routes: readonly AppRoute[]): RouteRecordRaw[] =>
  routes.map(({ path, name, component, children = [] }) => ({
    path,
    ...(name === undefined ? {} : { name }),
    component,
    children: recordsOf(children),
  }));

/**
 * Mounts a view of an app or of a driver module as the Inspector does, for the module's own tests in
 * a browser (34-02-03 §6.5). It does not run `background`.
 *
 * ```ts
 * const host = new FakeAppHost({ instance, mounted: true });
 * const view = await mountModule(module, { host, path: 'history', into: document.body });
 * ```
 *
 * @returns once the view is shown. Rejects when no route has the path or its component fails to load.
 */
export async function mountModule(
  module: { readonly routes: readonly AppRoute[] },
  options: MountModuleOptions,
): Promise<MountedModule> {
  const { host, path = '', into } = options;
  const router = createRouter({
    history: createMemoryHistory(),
    sensitive: true,
    // below a parent, as in the Inspector: the paths of a module are relative
    routes: [{ path: '/', component: RouterView, children: recordsOf(module.routes) }],
  });
  const target = router.resolve(`/${path}`);
  if (target.matched.length < 2) throw new Error(`mountModule: no route has the path "${path}"`);
  const [nuxtUi] = await Promise.all([import('@nuxt/ui'), router.push(target)]);

  const app = createApp({
    setup() {
      provideInspector(host);
      // tooltips and overlays need it around them
      return () => h(resolveComponent('UApp'), () => h(RouterView));
    },
  });
  provideNuxtUi(app, nuxtUi);
  app.use(router).mount(into);
  return {
    unmount: () => {
      app.unmount();
    },
  };
}
