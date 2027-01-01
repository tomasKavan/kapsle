import type { LocalizedText } from '@kapsle/client';

import type { Tone } from './tone.js';

/** What a notification shows (34-02-01 §8). */
export interface NotificationSpec {
  readonly mode: 'flash' | 'confirm' | 'sticky';
  readonly tone: Tone;
  readonly title: LocalizedText;
  readonly body?: LocalizedText;
  /** Shown after the app's label: "Drivers · dali1". */
  readonly origin?: LocalizedText;
  /** A path in the app's namespace. */
  readonly to?: string;
  /** For `confirm` only. */
  readonly actions?: readonly {
    readonly id: string;
    readonly label: LocalizedText;
    readonly primary?: true;
  }[];
  /** A number from 0 to 1 is a bar. Not on a `flash`. */
  readonly progress?: number | 'spinner';
}
