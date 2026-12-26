import type { WsExtensionPlugin } from '@kapsle/ws-kit';

import type { L10nConfig } from './l10n-config.js';

/** The `l10n` WS extension (32, 33 §7). */
export const l10nPlugin: WsExtensionPlugin<L10nConfig> = () => {
  throw new Error('NotImplemented');
};
