import type { Value } from '@kapsle/client';

/** What one subscription has heard. */
export interface DutEvents {
  /** The value of the newest event; `undefined` when that event is an error. */
  last(): Value | undefined;
}
