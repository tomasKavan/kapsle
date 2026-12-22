import type { LanguageTag, LocalizedText } from '@kapsle/client';

/** The text in the first language it has: each tag, then its primary subtag; `en` last (07 §7). */
export function resolveText(text: LocalizedText, langs: readonly LanguageTag[]): string {
  throw new Error(`NotImplemented: resolveText ${JSON.stringify({ text, langs })}`);
}
