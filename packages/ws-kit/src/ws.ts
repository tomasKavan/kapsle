import { createExtensionContexts } from './create-extension-contexts.js';
import { createSessionHost } from './create-session-host.js';
import { createWsListener } from './create-ws-listener.js';
import { WsRefusalError } from './ws-refusal-error.js';
import type { WsKit } from './ws-kit.js';
import type { WsRefusal } from './ws-refusal.js';

/** The `ws` namespace of the kit (33 §7). */
export const ws: WsKit['ws'] = {
  refusal(code: number, reason?: string): WsRefusal {
    return new WsRefusalError(code, reason);
  },
  createExtensionContexts,
  createSessionHost,
  createWsListener,
};
