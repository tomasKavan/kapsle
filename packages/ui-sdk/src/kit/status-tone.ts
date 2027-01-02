import { notImplemented } from '../not-implemented.js';
import type { Tone } from '../tone.js';

/** The status words every screen shares (34-02-02 §8). */
export type StatusWord =
  'running' | 'degraded' | 'down' | 'unreachable' | 'stale' | 'missing' | 'disabled' | 'staged';

/** The tone of a status word; `neutral` for a word that is not a {@link StatusWord}. */
export function statusTone(word: string): Tone {
  return notImplemented('statusTone', word);
}
