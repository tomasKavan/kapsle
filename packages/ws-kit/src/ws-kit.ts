import type { ExtensionContextsOptions } from './extension-contexts-options.js';
import type { ExtensionContexts } from './extension-contexts.js';
import type { SessionHostOptions } from './session-host-options.js';
import type { SessionHost } from './session-host.js';
import type { WsListenerDeps } from './ws-listener-deps.js';
import type { WsListenerOptions } from './ws-listener-options.js';
import type { WsListener } from './ws-listener.js';
import type { WsRefusal } from './ws-refusal.js';

/** The kit of a `ws-extension` factory and of the `api` kind (33 §7). */
export interface WsKit {
  readonly ws: {
    refusal(code: number, reason?: string): WsRefusal;
    createExtensionContexts(options: ExtensionContextsOptions): ExtensionContexts;
    createSessionHost(options: SessionHostOptions): SessionHost;
    createWsListener(options: WsListenerOptions, deps?: WsListenerDeps): WsListener;
  };
}
