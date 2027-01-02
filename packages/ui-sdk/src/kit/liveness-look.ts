import type { LocalizedText } from '@kapsle/client';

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

const LOOKS: Readonly<Record<Liveness, LivenessLook>> = {
  live: { tone: 'primary', hollow: false, text: { en: 'live' } },
  stale: { tone: 'warning', hollow: false, text: { en: 'stale' } },
  unreachable: { tone: 'error', hollow: false, text: { en: 'unreachable' } },
  'never-read': { tone: 'neutral', hollow: true, text: { en: 'never read' } },
};

/** The look of each state; no two are the same. */
export function livenessLook(state: Liveness): LivenessLook {
  return LOOKS[state];
}
