import type { AppRoute } from '@kapsle/ui-sdk';
import { shallowReactive } from 'vue';
import type { Router, RouteRecordRaw } from 'vue-router';

import { appView, type AppViewDeps } from './app-view.js';
import AppPage from './AppPage.vue';
import { appsOf } from './apps-of.js';
import { errorText } from './error-text.js';
import type { ScopedHost } from './host.js';
import type { MountedApp, MountedApps } from './mounted-apps.js';
import { openApp, routesIn } from './routes.js';
import type { SpaLog } from './spa-log.js';

function recordsOf(routes: readonly AppRoute[], deps: AppViewDeps): RouteRecordRaw[] {
  return routes.map(({ path, name, component, children = [] }) => {
    // the router takes such a path from its root, outside the namespace
    if (path.startsWith('/')) throw new Error(`the route "${path}" is not relative`);
    return {
      path,
      ...(name === undefined ? {} : { name }),
      component: appView(component, deps),
      children: recordsOf(children, deps),
    };
  });
}

export function createMountedApps(
  router: Router,
  inspector: MountedApps['inspector'],
  log: SpaLog,
): MountedApps {
  const mounted = shallowReactive(new Map<string, MountedApp>());
  const started = new Set<string>();

  /** With the instance as it is now: its config may have changed since the last view. */
  const openHost = (namespace: string): ScopedHost => {
    const running = inspector.value;
    if (running === undefined) throw new Error('the Inspector has not started');
    const opened = openApp(namespace, appsOf(running.plugins), running.instances.value);
    if (opened.kind !== 'view') throw new Error(`${namespace} has no view: ${opened.kind}`);
    return running.hosts.view(opened.app, opened.instance);
  };

  const apps: MountedApps = {
    inspector,
    get: (namespace) => mounted.get(namespace),
    async mount(app, namespace) {
      if (inspector.value === undefined || started.has(namespace)) return;
      started.add(namespace);
      const loaded = await inspector.value.modules.app(app);
      if (!loaded.ok) {
        mounted.set(namespace, loaded);
        return;
      }
      try {
        router.addRoute({
          path: namespace,
          component: AppPage,
          props: { apps },
          meta: { namespace },
          children: recordsOf(routesIn(namespace, loaded.module.routes), {
            package: app.package,
            log,
            openHost: () => openHost(namespace),
          }),
        });
        mounted.set(namespace, { ok: true });
      } catch (error) {
        mounted.set(namespace, { ok: false, error: errorText(error) });
      }
    },
  };
  return apps;
}
