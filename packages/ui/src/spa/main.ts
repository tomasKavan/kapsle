import 'virtual:kapsle-ui.css';

import ui from '@nuxt/ui/vue-plugin';
import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';

import App from './App.vue';
import { browserColorMode } from './browser-color-mode.js';
import HomeView from './HomeView.vue';
import { registerIcons } from './register-icons.js';

registerIcons();

const colorMode = browserColorMode();
const router = createRouter({
  history: createWebHistory('/ui/'),
  routes: [{ path: '/:rest(.*)*', component: HomeView, props: { colorMode } }],
});

createApp(App).use(router).use(ui).mount('#app');
