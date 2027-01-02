import { createClient } from '@kapsle/client';
import { shallowRef } from 'vue';
import type { Router } from 'vue-router';

import { version } from '../../package.json';
import AppPage from './AppPage.vue';
import { browserFiles } from './browser-files.js';
import { consoleLog } from './console-log.js';
import { createMountedApps } from './create-mounted-apps.js';
import { errorText } from './error-text.js';
import { createLogShell } from './log-shell.js';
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
 */
export function openInspector(router: Router, onFailure: (error: string) => void): void {
  const inspector = shallowRef<Inspector>();
  router.addRoute({
    path: '/apps/:appId/:rest(.*)*',
    component: AppPage,
    props: { apps: createMountedApps(router, inspector) },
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
    languages: navigator.languages,
    shell: createLogShell(consoleLog),
    log: consoleLog,
  }).then(
    (started) => {
      inspector.value = started;
    },
    (error: unknown) => {
      consoleLog.error('the Inspector did not start', error);
      onFailure(errorText(error));
    },
  );
}
