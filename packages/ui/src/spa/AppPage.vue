<script setup lang="ts">
import { PageBlock } from '@kapsle/ui-sdk';
import { computed, watchEffect } from 'vue';
import { RouterView, useRoute, useRouter, type RouteLocationMatched } from 'vue-router';

import { appsOf } from './apps-of.js';
import MessagePage from './MessagePage.vue';
import type { MountedApps } from './mounted-apps.js';
import { openApp } from './routes.js';

// The page of every path below `/apps/`: of one whose app has no routes yet, and of the namespace
// with its routes (34-02-03 §9). It decides what is shown, so a route that stays after its instance
// is gone opens nothing.
const props = defineProps<{ apps: MountedApps }>();

const route = useRoute();
const router = useRouter();

const opened = computed(() => {
  const inspector = props.apps.inspector.value;
  if (inspector === undefined) return undefined;
  return openApp(route.path, appsOf(inspector.plugins), inspector.instances.value);
});

/** Whether a view of the app itself is matched, not only its namespace. */
const isInside = (matched: readonly RouteLocationMatched[], namespace: string): boolean =>
  matched.length > 1 && matched[0]?.meta['namespace'] === namespace;

/** Whether the routes of the app, which are in the router now, have this path. */
const hasRoute = (namespace: string): boolean =>
  isInside(router.resolve(route.fullPath).matched, namespace);

type Shown =
  | { readonly kind: 'view'; readonly key: string }
  | { readonly kind: 'text'; readonly text: string };
const text = (shown: string): Shown => ({ kind: 'text', text: shown });

const shown = computed((): Shown => {
  const now = opened.value;
  if (now === undefined) return text('Loading…');
  switch (now.kind) {
    case 'waiting':
      return text('Waiting for the connection…');
    case 'unknown-app':
      return text(`There is no app "${now.appId}".`);
    case 'no-instance':
      return text(
        now.id === undefined
          ? `The app "${now.app.id}" has no instance to open.`
          : `The app "${now.app.id}" has no instance "${now.id}".`,
      );
    case 'broken-instance':
      return text(`The config of "${now.id}" has issues. Correct it in Config.`);
    case 'view': {
      const { app, instance, namespace } = now;
      const mounted = props.apps.get(namespace);
      if (mounted === undefined) return text('Loading…');
      if (!mounted.ok) {
        return text(`The app "${app.id}" of ${app.package} failed to load: ${mounted.error}`);
      }
      // a changed instance is another key: its views start again, with a new host
      if (isInside(route.matched, namespace)) {
        return { kind: 'view', key: JSON.stringify([namespace, instance]) };
      }
      return text(hasRoute(namespace) ? 'Loading…' : `The app "${app.id}" has no such page.`);
    }
  }
});

watchEffect(() => {
  const now = opened.value;
  if (now?.kind !== 'view') return;
  const { app, namespace } = now;
  const mounted = props.apps.get(namespace);
  if (mounted === undefined) void props.apps.mount(app, namespace);
  else if (mounted.ok && !isInside(route.matched, namespace) && hasRoute(namespace)) {
    void router.replace(route.fullPath);
  }
});
</script>

<template>
  <RouterView v-if="shown.kind === 'view'" :key="shown.key" />
  <PageBlock v-else><MessagePage :text="shown.text" /></PageBlock>
</template>
