import type { LanguageTag } from '@kapsle/module-sdk';

/** What `l10n` keeps in `session.state.l10n` (33 §7). */
export interface L10nState {
  /** Most wanted first; `['*']` resolves nothing (32 §2). */
  readonly lang: readonly LanguageTag[];
}
