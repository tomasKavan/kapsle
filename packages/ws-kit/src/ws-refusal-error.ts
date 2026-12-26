import type { WsRefusal } from './ws-refusal.js';

/** The refusal `ws.refusal` makes (33 §7). */
export class WsRefusalError extends Error implements WsRefusal {
  readonly code: number;
  readonly reason?: string;

  constructor(code: number, reason?: string) {
    super(`refused with ${String(code)}${reason === undefined ? '' : `: ${reason}`}`);
    this.name = 'WsRefusalError';
    this.code = code;
    if (reason !== undefined) this.reason = reason;
  }
}
