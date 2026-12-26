import type { HostedExtension } from './hosted-extension.js';
import type { WsExtensionDescriptor } from './ws-extension-descriptor.js';

/** Creates the extensions of one api, each with its own context (33 §7). */
export interface ExtensionContexts {
  /** Call it in the order of the api's list, and give the results to the session host. */
  create<C>(id: string, descriptor: WsExtensionDescriptor<C>, config: C): HostedExtension;
}
