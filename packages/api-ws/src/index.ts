/** This package's own npm name. */
export const packageName: string = '@kapsle/api-ws';

export type { L10nConfig } from './l10n-config.js';
export { l10nPlugin } from './l10n-plugin.js';
export type { L10nState } from './l10n-state.js';
export type { PublicConfig } from './public-config.js';
export { publicPlugin } from './public-plugin.js';
export type {
  WsApiConfig,
  WsLimitsConfig,
  WsListenConfig,
  WsUploadConfig,
} from './ws-api-config.js';
export { wsPlugin } from './ws-plugin.js';
