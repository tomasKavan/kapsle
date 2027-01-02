/** The calls of a host, each with the check of its argument before it (34-02-03 §5). */
import {
  checkHostArgument,
  updateNotification,
  type InspectorHost,
  type PageAction,
  type PageHost,
} from '@kapsle/ui-sdk';

import { loggedCallback } from './logged-callback.js';
import type { SpaLog } from './spa-log.js';

/** `update` of the handle is checked too, against what is shown after the updates before it. */
export function checkedNotify(notify: InspectorHost['notify']): InspectorHost['notify'] {
  return (spec) => {
    checkHostArgument('notify', spec);
    const handle = notify(spec);
    let shown = spec;
    return {
      update: (patch) => {
        shown = updateNotification(shown, patch);
        handle.update(patch);
      },
      cancel: () => {
        handle.cancel();
      },
      result: handle.result,
    };
  };
}

/** A wrong request rejects, it does not throw. */
export function checkedConfirm(confirm: InspectorHost['confirm']): InspectorHost['confirm'] {
  return async (request) => {
    checkHostArgument('confirm', request);
    return confirm(request);
  };
}

/** @param log gets what the `run` of an action throws */
export function checkedPage(page: PageHost, log: SpaLog): PageHost {
  const safe = (action: PageAction): PageAction => ({
    ...action,
    run: loggedCallback(log, `the action ${action.id}`, action.run.bind(action)),
  });
  return {
    title: (text) => {
      checkHostArgument('page.title', text);
      page.title(text);
    },
    crumbs: (items) => {
      checkHostArgument('page.crumbs', items);
      page.crumbs(items);
    },
    actions: (items) => {
      checkHostArgument('page.actions', items);
      page.actions(items.map(safe));
    },
    banner: (banner) => {
      checkHostArgument('page.banner', banner);
      const { action } = banner;
      return page.banner(action === undefined ? banner : { ...banner, action: safe(action) });
    },
  };
}
