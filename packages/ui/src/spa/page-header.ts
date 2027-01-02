import type { InspectorHost, PageAction } from '@kapsle/ui-sdk';

import type { MenuItem } from './menu.js';
import type { PageContent } from './page-stack.js';

/** The header of the current view, its texts in the language of the user (34-02-01 §4.4). */
export interface PageHeader {
  /** `undefined` when the view set none and has no menu item. */
  readonly title: string | undefined;
  /** `to` is a path of the router. */
  readonly crumbs: readonly { readonly label: string; readonly to?: string }[];
  /** Where the back arrow of a phone leads; without it there is no arrow. */
  readonly back: string | undefined;
  /** At most one is `primary`: of several, the first. */
  readonly actions: readonly PageAction[];
}

/** Where the page is. */
export interface PagePlace {
  /** The current item of the menu. */
  readonly item: MenuItem | undefined;
  /** The path of the router. */
  readonly path: string;
}

/**
 * The label of the menu item is the first crumb, and the title of a view that set none. It is not
 * both at once: a view with no crumbs, titled like its menu item, has no crumb. `back` is the last
 * crumb that leads to another path.
 */
export function pageHeaderOf(
  content: PageContent,
  place: PagePlace,
  t: InspectorHost['t'],
): PageHeader {
  throw new Error(`NotImplemented: pageHeaderOf ${place.path} ${typeof content} ${typeof t}`);
}
