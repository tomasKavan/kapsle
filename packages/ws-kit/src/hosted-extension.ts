import type { WsExtension } from './ws-extension.js';

/** An extension with its plugin id, one entry per id in an api's list (33 §7). */
export interface HostedExtension {
  readonly id: string;
  readonly extension: WsExtension;
}
