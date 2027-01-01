import type { LocalizedText } from '@kapsle/client';

import type { Tone } from './tone.js';

/** A question the host asks before an action (34 §6). */
export interface ConfirmRequest {
  readonly title: LocalizedText;
  readonly body?: LocalizedText;
  /** The address and the arguments, for example. */
  readonly details?: readonly { readonly label: LocalizedText; readonly value: string }[];
  /** `error` for a destructive action. */
  readonly tone?: Tone;
  readonly confirmLabel?: LocalizedText;
}
