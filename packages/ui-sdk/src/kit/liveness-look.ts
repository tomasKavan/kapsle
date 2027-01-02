import type { LocalizedText } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';
import type { Tone } from '../tone.js';

/** How fresh a value or an item is (34-02-02 §9.2). */
export type Liveness = 'live' | 'stale' | 'unreachable' | 'never-read';

/** How a live dot looks, and what a screen reader says. */
export interface LivenessLook {
  readonly tone: Tone;
  /** Only an outline. */
  readonly hollow: boolean;
  readonly text: LocalizedText;
}

/** The look of each state; no two are the same. */
export function livenessLook(state: Liveness): LivenessLook {
  return notImplemented('livenessLook', state);
}
