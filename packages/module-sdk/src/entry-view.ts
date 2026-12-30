import type { Entry } from './entry.js';

/** One config entry as the `config` reading shows it (03 §2.3). */
export type EntryView = {
  source: 'static' | 'dynamic';
  /** `left-out`: not started because of its issues (02 §7). */
  state: 'active' | 'left-out';
  /** As in the file, with no secret: see 03 §4. */
  entry: Entry;
};
