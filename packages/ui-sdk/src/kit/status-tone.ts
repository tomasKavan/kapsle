import type { Tone } from '../tone.js';

/** The status words every screen shares (34-02-02 §8). */
export type StatusWord =
  'running' | 'degraded' | 'down' | 'unreachable' | 'stale' | 'missing' | 'disabled' | 'staged';

const TONES: ReadonlyMap<string, Tone> = new Map<StatusWord, Tone>([
  ['running', 'success'],
  ['degraded', 'warning'],
  ['down', 'error'],
  ['unreachable', 'error'],
  ['stale', 'warning'],
  ['missing', 'error'],
  ['disabled', 'neutral'],
  ['staged', 'info'],
]);

/** The tone of a status word; `neutral` for a word that is not a {@link StatusWord}. */
export function statusTone(word: string): Tone {
  return TONES.get(word) ?? 'neutral';
}
