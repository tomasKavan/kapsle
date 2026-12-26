import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';
import type { WsKit } from '@kapsle/ws-kit';

import type { WsApiConfig } from './ws-api-config.js';

/** The `ws` api: every linked driver over WebSocket (33). */
export const wsPlugin: Plugin<ModuleDescriptor<WsApiConfig>, WsKit> = () => {
  throw new Error('NotImplemented');
};
