import type { Millis } from '@kapsle/module-sdk';

/** The state of a line, as `health()` answers it (13 §2, §5). */
export interface LineHealth {
  readonly state: 'unknown' | 'connecting' | 'open' | 'reconnecting' | 'closed';
  readonly consecutiveFailures: number;
  /** On the scale of the line's `Clock`, never a wall-clock time. */
  readonly lastOpenAt: Millis | null;
}
