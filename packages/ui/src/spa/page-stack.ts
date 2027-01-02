import type { PageHost } from '@kapsle/ui-sdk';
import { shallowRef, type ShallowRef } from 'vue';

import type { Shell } from './shell.js';

/** What the mounted views put on the page. */
export interface PageContent {
  readonly title?: Parameters<PageHost['title']>[0];
  readonly crumbs: Parameters<PageHost['crumbs']>[0];
  readonly actions: Parameters<PageHost['actions']>[0];
  readonly banner?: Parameters<PageHost['banner']>[0];
}

/**
 * The pages of the mounted views. There may be several: nested views, and for a moment the next view
 * and the last one. Each part is the one of the newest open page that set it, so closing a page takes
 * away only its own.
 */
export interface PageStack {
  readonly content: Readonly<ShallowRef<PageContent>>;
  /**
   * A page has one banner: a newer one replaces it, and `cancel` of the older does nothing then.
   * What a closed page is told has no effect.
   */
  readonly open: Shell['openPage'];
}

/** What one page set so far. */
type PageParts = { -readonly [Part in keyof PageContent]?: PageContent[Part] };

/** @param pages the newest last */
function contentOf(pages: readonly PageParts[]): PageContent {
  const title = pages.findLast((page) => page.title !== undefined)?.title;
  const banner = pages.findLast((page) => page.banner !== undefined)?.banner;
  return {
    ...(title === undefined ? {} : { title }),
    crumbs: pages.findLast(({ crumbs }) => crumbs !== undefined)?.crumbs ?? [],
    actions: pages.findLast(({ actions }) => actions !== undefined)?.actions ?? [],
    ...(banner === undefined ? {} : { banner }),
  };
}

export function createPageStack(): PageStack {
  /** The open ones, in the order they were opened. */
  const pages = new Set<PageParts>();
  const content = shallowRef(contentOf([]));
  const show = (): void => {
    content.value = contentOf([...pages]);
  };

  return {
    content,
    open: () => {
      const parts: PageParts = {};
      pages.add(parts);
      return {
        page: {
          title: (text) => {
            parts.title = text;
            show();
          },
          crumbs: (items) => {
            parts.crumbs = items;
            show();
          },
          actions: (items) => {
            parts.actions = items;
            show();
          },
          banner: (banner) => {
            // a copy, so `cancel` knows its own, also when one object is shown twice
            const own = { ...banner };
            parts.banner = own;
            show();
            return {
              cancel: () => {
                if (parts.banner !== own) return;
                delete parts.banner;
                show();
              },
            };
          },
        },
        close: () => {
          pages.delete(parts);
          show();
        },
      };
    },
  };
}
