import type { Plugin } from '@kapsle/module-sdk';

import type { WsExtensionDescriptor } from './ws-extension-descriptor.js';
import type { WsKit } from './ws-kit.js';

/** The factory of a `ws-extension` plugin (04 §5.1a). */
export type WsExtensionPlugin<C> = Plugin<WsExtensionDescriptor<C>, WsKit>;
