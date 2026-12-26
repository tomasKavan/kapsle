import type { ExtensionContext, WsExtension } from '@kapsle/ws-kit';

import type { L10nConfig } from './l10n-config.js';

/** The `l10n` extension: each session gets every `LocalizedText` in its language (32). */
export const createL10n: (ctx: ExtensionContext, config: L10nConfig) => WsExtension = () => {
  throw new Error('NotImplemented');
};
