import type { Tone } from '@kapsle/ui-sdk';

import { notImplemented } from './not-implemented.js';
import type { OpenNotification } from './notifications.js';

/** How many notifications are open, and the tone of the most severe (34-02-01 §4.1). */
export interface OpenCount {
  /** At least 1. */
  readonly total: number;
  readonly tone: Tone;
}

/** `error` is the highest, then `warning`. `undefined` when there is none. */
export function highestTone(tones: readonly Tone[]): Tone | undefined {
  return notImplemented('highestTone', tones);
}

/** Counts each `confirm` and `sticky`, never a `flash`. `undefined` when there is none. */
export function openCount(notifications: readonly OpenNotification[]): OpenCount | undefined {
  return notImplemented('openCount', notifications);
}
