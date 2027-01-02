import type { WsExtensionPlugin } from '@kapsle/ws-kit';

import type { PublicConfig } from './public-config.js';

/** The `public` WS extension: every client may connect, with no login (33 §7.1). */
export const publicPlugin: WsExtensionPlugin<PublicConfig> = () => {
  throw new Error('NotImplemented: public');
};
