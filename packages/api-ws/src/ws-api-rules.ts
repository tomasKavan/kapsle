import type { Configurable } from '@kapsle/module-sdk';

import type { WsApiConfig } from './ws-api-config.js';

/** Exactly one extension decides who may connect, and it has the `publicUrl` it needs (33 §7.1). */
export const wsApiRules: NonNullable<Configurable<WsApiConfig>['rules']> = () => {
  throw new Error('NotImplemented: the rules of the ws api');
};
