import type { Configurable } from '@kapsle/module-sdk';

import type { ExtensionContext } from './extension-context.js';
import type { WsExtension } from './ws-extension.js';

/** A `ws-extension` plugin; its `declaredLinks` are its private drivers (33 §7). */
export interface WsExtensionDescriptor<Config> extends Configurable<Config> {
  /** Once, at the api's configure. */
  create(ctx: ExtensionContext, config: Config): WsExtension;
}
