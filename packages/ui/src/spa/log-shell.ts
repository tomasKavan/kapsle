import { resolveText } from '@kapsle/module-sdk';
import { updateNotification, type NotificationSpec } from '@kapsle/ui-sdk';

import type { Shell } from './shell.js';
import type { SpaLog } from './spa-log.js';

/**
 * A `Shell` that draws nothing: a notification goes to the log. Nobody can answer, so `confirm` is
 * `false` and `askProof` is `null`.
 */
export function createLogShell(log: SpaLog): Shell {
  const write = ({ tone, title, body, origin, to }: NotificationSpec): void => {
    const fields = {
      ...(body === undefined ? {} : { body: resolveText(body, []) }),
      ...(origin === undefined ? {} : { origin: resolveText(origin, []) }),
      ...(to === undefined ? {} : { to }),
    };
    if (tone === 'error') log.error(resolveText(title, []), undefined, fields);
    else log.warn(resolveText(title, []), fields);
  };

  return {
    notify: (spec) => {
      let shown = spec;
      write(shown);
      return {
        update: (patch) => {
          shown = updateNotification(shown, patch);
          // a progress bar that only moves would fill the log
          if (patch.title !== undefined || patch.body !== undefined) write(shown);
        },
        cancel: () => undefined,
        result: Promise.resolve(null),
      };
    },
    confirm: ({ title }) => {
      log.warn('nobody can confirm this yet, so it is refused', { title: resolveText(title, []) });
      return Promise.resolve(false);
    },
    askProof: ({ address, method }) => {
      log.warn('nobody can give a proof yet, so it is refused', { address, method });
      return Promise.resolve(null);
    },
    setMenuLabel: () => undefined,
    openPage: () => ({
      page: {
        title: () => undefined,
        crumbs: () => undefined,
        actions: () => undefined,
        banner: () => ({ cancel: () => undefined }),
      },
      close: () => undefined,
    }),
  };
}
