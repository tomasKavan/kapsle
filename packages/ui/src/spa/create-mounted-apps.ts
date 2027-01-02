import { PageBlock, provideInspector, type AppRoute } from '@kapsle/ui-sdk';
import {
  defineAsyncComponent,
  defineComponent,
  h,
  onUnmounted,
  shallowReactive,
  type Component,
} from 'vue';
import type { Router, RouteRecordRaw } from 'vue-router';

import AppPage from './AppPage.vue';
import { appsOf } from './apps-of.js';
import { errorText } from './error-text.js';
import type { ScopedHost } from './host.js';
import { LOAD_DEADLINE_MS } from './load-deadline.js';
import MessagePage from './MessagePage.vue';
import type { MountedApp, MountedApps } from './mounted-apps.js';
import { openApp, routesIn } from './routes.js';

/** A view of an app: each time it is mounted it has a host of its own, which ends with it. */
function viewOf(component: AppRoute['component'], openHost: () => ScopedHost): Component {
  const View = defineAsyncComponent({
    loader: component,
    timeout: LOAD_DEADLINE_MS,
    errorComponent: ({ error }: { readonly error: Error }) =>
      h(PageBlock, null, () =>
        h(MessagePage, { text: `This page failed to load: ${error.message}` }),
      ),
  });
  return defineComponent({
    setup() {
      const scoped = openHost();
      provideInspector(scoped.host);
      onUnmounted(() => {
        scoped.end();
      });
      return () => h(View);
    },
  });
}

function recordsOf(routes: readonly AppRoute[], openHost: () => ScopedHost): RouteRecordRaw[] {
  return routes.map(({ path, name, component, children = [] }) => {
    // the router takes such a path from its root, outside the namespace
    if (path.startsWith('/')) throw new Error(`the route "${path}" is not relative`);
    return {
      path,
      ...(name === undefined ? {} : { name }),
      component: viewOf(component, openHost),
      children: recordsOf(children, openHost),
    };
  });
}

export function createMountedApps(
  router: Router,
  inspector: MountedApps['inspector'],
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
          children: recordsOf(routesIn(namespace, loaded.module.routes), () => openHost(namespace)),
        });
        mounted.set(namespace, { ok: true });
      } catch (error) {
        mounted.set(namespace, { ok: false, error: errorText(error) });
      }
    },
  };
  return apps;
}
