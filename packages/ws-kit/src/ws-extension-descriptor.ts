import type { Configurable } from '@kapsle/module-sdk';

import type { ExtensionContext } from './extension-context.js';
import type { WsExtension } from './ws-extension.js';

/** A `ws-extension` plugin; its `declaredLinks` are its private drivers (33 §7). */
export interface WsExtensionDescriptor<Config> extends Configurable<Config> {
  /** `auth`: it decides who may connect (33 §7.1). */
  readonly role?: 'auth';
  /** The `publicUrl` of the api must be set (33 §7.1). */
  readonly needsPublicUrl?: true;
  /** Once, at the api's configure. */
  create(ctx: ExtensionContext, config: Config): WsExtension;
}
