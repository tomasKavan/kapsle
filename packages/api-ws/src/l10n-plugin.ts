import type { WsExtensionPlugin } from '@kapsle/ws-kit';

import type { L10nConfig } from './l10n-config.js';
import { createL10n } from './l10n.js';

/** The `l10n` WS extension (32, 33 §7). */
export const l10nPlugin: WsExtensionPlugin<L10nConfig> = ({ Values }) => ({
  meta: { label: { en: 'Localization' } },
  config: Values.struct({
    defaultLang: Values.string({
      default: 'en',
      label: 'Default language',
      hint: 'BCP 47, e.g. cs',
    }),
    cacheEntries: Values.uint16({ default: 64 }),
  }),
  create: createL10n,
});
