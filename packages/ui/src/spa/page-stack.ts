import type { PageHost } from '@kapsle/ui-sdk';
import type { ShallowRef } from 'vue';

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

export function createPageStack(): PageStack {
  throw new Error('NotImplemented: createPageStack');
}
