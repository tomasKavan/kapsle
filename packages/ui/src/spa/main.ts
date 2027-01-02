import 'virtual:kapsle-ui.css';

import * as nuxtUi from '@nuxt/ui';
import ui from '@nuxt/ui/vue-plugin';
import { createApp, h, shallowRef } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import { z } from 'zod';

import App from './App.vue';
import { browserColorMode } from './browser-color-mode.js';
import HomeView from './HomeView.vue';
import { registerIcons } from './register-icons.js';

// The content security policy has no `unsafe-eval` (34-02-03 §7), and zod tries `new Function` when
// an object schema is made. So this runs before any module that has a schema is imported: our own
// packages have some, so nothing above may import them; below, `import()` does.
z.config({ jitless: true });

registerIcons();

const router = createRouter({
  history: createWebHistory('/ui/'),
  // ids differ in case too: `roof` and `Roof` are two instances
  sensitive: true,
  routes: [{ path: '/:rest(.*)*', component: HomeView, props: { colorMode: browserColorMode() } }],
});
const failure = shallowRef<string>();

// before the mount, so the first navigation knows the paths of the apps
const { openInspector } = await import('./open-inspector.js');
const { provideNuxtUi } = await import('@kapsle/ui-sdk');
const frame = openInspector(router, (error) => {
  failure.value = error;
});

const app = createApp(() => h(App, { frame, failure: failure.value }));
provideNuxtUi(app, nuxtUi);
app.use(router).use(ui).mount('#app');
