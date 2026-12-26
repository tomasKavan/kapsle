import type { Value } from './value.js';

/** What a request may set besides its address and payload (33 §3.1). */
export interface CallOptions {
  readonly timeoutMs?: number;
  readonly options?: Readonly<Record<string, Value>>;
}
