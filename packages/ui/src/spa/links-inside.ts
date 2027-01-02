import type { InspectorHost, PageHost } from '@kapsle/ui-sdk';

import { pathInside } from './routes.js';

/**
 * `notify` of an app: `to` becomes a path of the router. Without a `to` it is the namespace, which
 * tells the shell whose notification it is (34-02-01 §8).
 */
export function notifyInside(
  namespace: string,
  notify: InspectorHost['notify'],
): InspectorHost['notify'] {
  return (spec) => {
    const handle = notify({ ...spec, to: pathInside(namespace, spec.to ?? '') });
    return {
      update: (patch) => {
        handle.update(
          patch.to === undefined ? patch : { ...patch, to: pathInside(namespace, patch.to) },
        );
      },
      cancel: () => {
        handle.cancel();
      },
      result: handle.result,
    };
  };
}

/** The page of a view of an app: the `to` of a crumb becomes a path of the router. */
export function pageInside(namespace: string, page: PageHost): PageHost {
  return {
    title: (text) => {
      page.title(text);
    },
    crumbs: (items) => {
      page.crumbs(
        items.map((item) =>
          item.to === undefined ? item : { ...item, to: pathInside(namespace, item.to) },
        ),
      );
    },
    actions: (items) => {
      page.actions(items);
    },
    banner: (banner) => page.banner(banner),
  };
}
