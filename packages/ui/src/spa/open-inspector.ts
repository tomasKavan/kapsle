import { createClient } from '@kapsle/client';
import { systemCalendar } from '@kapsle/module-sdk';
import { h, shallowRef, type FunctionalComponent } from 'vue';
import type { Router } from 'vue-router';

import { version } from '../../package.json';
import AppPage from './AppPage.vue';
import { browserClock } from './browser-clock.js';
import { browserFiles } from './browser-files.js';
import { consoleLog } from './console-log.js';
import { createMountedApps } from './create-mounted-apps.js';
import { errorText } from './error-text.js';
import { createFrameContent, type FollowedInspector } from './frame-content.js';
import { createFrameShell } from './frame-shell.js';
import FrameLayout from './FrameLayout.vue';
import { createHostBanners } from './host-banner.js';
import { createFollowedNode } from './node-facts.js';
import { startInspector, type Inspector } from './start.js';

/** The WS API of the node this page came from (33 §2). */
function socketUrl(): string {
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}/ws`;
}

/**
 * Adds the pages of the apps to `router` and starts the Inspector behind them.
 *
 * @param onFailure gets why it did not start
 * @returns the frame, with a slot for the page
 */
export function openInspector(
  router: Router,
  onFailure: (error: string) => void,
): FunctionalComponent {
  const inspector = shallowRef<Inspector>();
  const followed = shallowRef<FollowedInspector>();
  const shell = createFrameShell(consoleLog, { clock: browserClock, calendar: systemCalendar });
  const { languages } = navigator;
  router.addRoute({
    path: '/apps/:appId/:rest(.*)*',
    component: AppPage,
    props: { apps: createMountedApps(router, inspector, consoleLog) },
  });

  startInspector({
    ...browserFiles,
    createClient,
    socketUrl: socketUrl(),
    version,
    reload: () => {
      window.location.reload();
    },
    navigate: (path) => {
      router.push(path).catch((error: unknown) => {
        consoleLog.error('a navigation failed', error, { path });
      });
    },
    languages,
    shell,
    log: consoleLog,
  }).then(
    (started) => {
      followed.value = {
        inspector: started,
        node: createFollowedNode(started.client, started.access),
        banners: createHostBanners(started.client),
      };
      inspector.value = started;
    },
    (error: unknown) => {
      consoleLog.error('the Inspector did not start', error);
      onFailure(errorText(error));
    },
  );

  const content = createFrameContent({
    shell,
    followed,
    languages,
    path: () => router.currentRoute.value.path,
  });
  return (_props, { slots }) => h(FrameLayout, { content: content() }, slots);
}
