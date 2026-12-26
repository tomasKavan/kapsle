import type { WsRefusal } from './ws-refusal.js';

/** The kit of a `ws-extension` factory and of the `api` kind (33 §7). */
export interface WsKit {
  readonly ws: {
    refusal(code: number, reason?: string): WsRefusal;
  };
}
