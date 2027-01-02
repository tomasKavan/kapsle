import { PageBlock, provideInspector, type AppRoute } from '@kapsle/ui-sdk';
import {
  defineAsyncComponent,
  defineComponent,
  h,
  onErrorCaptured,
  onUnmounted,
  shallowRef,
  watch,
  type Component,
  type VNode,
} from 'vue';
import { useRoute } from 'vue-router';

import { errorText } from './error-text.js';
import type { ScopedHost } from './host.js';
import { isViewFailure } from './is-view-failure.js';
import { LOAD_DEADLINE_MS } from './load-deadline.js';
import MessagePage from './MessagePage.vue';
import type { SpaLog } from './spa-log.js';

/** What the views of an app are made with. */
export interface AppViewDeps {
  /** The npm name of the package, for the text of a view that threw. */
  readonly package: string;
  readonly log: SpaLog;
  openHost(): ScopedHost;
}

const message = (text: string): VNode => h(PageBlock, null, () => h(MessagePage, { text }));

/**
 * A view of an app: each time it is mounted it has a host of its own, which ends with it. One that
 * throws in a setup or a render is unmounted, and its error is shown in its place until the next
 * navigation (34-02-03 §11).
 */
export function appView(component: AppRoute['component'], deps: AppViewDeps): Component {
  const View = defineAsyncComponent({
    loader: component,
    timeout: LOAD_DEADLINE_MS,
    errorComponent: ({ error }: { readonly error: Error }) =>
      message(`This page failed to load: ${error.message}`),
  });
  const Hosted = defineComponent({
    setup() {
      const scoped = deps.openHost();
      provideInspector(scoped.host);
      onUnmounted(() => {
        scoped.end();
      });
      return () => h(View);
    },
  });
  return defineComponent({
    setup() {
      const failure = shallowRef<string>();
      const route = useRoute();
      // the router keeps this component when only the query or a parameter changes
      watch(
        () => route.fullPath,
        () => {
          failure.value = undefined;
        },
      );
      onErrorCaptured((error, _instance, info) => {
        // Vue logs the error of a callback
        if (!isViewFailure(info)) return true;
        deps.log.error('a view threw', error, { package: deps.package, path: route.fullPath });
        failure.value = errorText(error);
        return false;
      });
      return () =>
        failure.value === undefined
          ? h(Hosted)
          : message(`This page of ${deps.package} failed: ${failure.value}`);
    },
  });
}
