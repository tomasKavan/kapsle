import type { CallOutcome } from './call-outcome.js';
import type { Request } from './envelope.js';

/** What answers one bound field (09 §3.6). */
export interface BindHandlers<T, TSet, E extends string = never> {
  onGet?(req: Request): T | Promise<T>;
  onSet?(value: TSet, req: Request): TSet | Promise<TSet>;
  onCall?(payload: TSet, req: Request): Promise<CallOutcome<T, E>>;
}
