import type { WsKit } from './ws-kit.js';
import type { WsRefusal } from './ws-refusal.js';

/** The `ws` namespace of the kit (33 §7). */
export const ws: WsKit['ws'] = {
  refusal(code: number, reason?: string): WsRefusal {
    throw new Error(`NotImplemented: ws.refusal(${String(code)}, ${String(reason)})`);
  },
};
