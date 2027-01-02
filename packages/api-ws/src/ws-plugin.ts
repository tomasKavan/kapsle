import { isDeepStrictEqual } from 'node:util';

import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';
import type { WsKit } from '@kapsle/ws-kit';

import { wsApiConfig, type WsApiConfig } from './ws-api-config.js';
import { wsApiRules } from './ws-api-rules.js';
import { createWsApi } from './ws-api.js';

/** The `ws` api: every linked driver over WebSocket (33). */
export const wsPlugin: Plugin<ModuleDescriptor<WsApiConfig>, WsKit> = ({ Values, ws }) => ({
  meta: { label: { en: 'WS API' } },
  config: wsApiConfig(Values),
  rules: wsApiRules,
  isConfigEqual: isDeepStrictEqual,
  createInstance: (ctx) => createWsApi(ctx, ws),
});
