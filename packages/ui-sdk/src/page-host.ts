import type { LocalizedText } from '@kapsle/client';

import type { PageAction } from './page-action.js';
import type { Tone } from './tone.js';

/** The page around a mounted view (34-02-03 §5). */
export interface PageHost {
  title(text: LocalizedText): void;
  crumbs(items: readonly { readonly label: LocalizedText; readonly to?: string }[]): void;
  /** In the header; on a phone in "⋯" (34-02-01 §4.4). */
  actions(items: readonly PageAction[]): void;
  /** Gone when the view unmounts, or with `cancel`. */
  banner(b: { readonly tone: Tone; readonly text: LocalizedText; readonly action?: PageAction }): {
    cancel(): void;
  };
}
