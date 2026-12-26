import type { LanguageTag } from '@kapsle/module-sdk';

/** The config of the `l10n` extension (32 §6). */
export interface L10nConfig {
  /** For a session with neither `hello.lang` nor `Accept-Language` (32 §2). */
  readonly defaultLang: LanguageTag;
  /** Resolved introspections kept in memory (32 §5). */
  readonly cacheEntries: number;
}
