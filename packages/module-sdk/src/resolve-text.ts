import type { LanguageTag, LocalizedText } from '@kapsle/client';

/** The text in the first language it has: each tag, then its primary subtag; `en` last (07 §7). */
export function resolveText(text: LocalizedText, langs: readonly LanguageTag[]): string {
  if (typeof text === 'string') return text;
  const tags = [...langs.flatMap((lang) => [lang, lang.replace(/-.*$/, '')]), 'en'];
  for (const tag of tags) {
    const found = Object.hasOwn(text, tag) ? text[tag] : undefined;
    if (found !== undefined) return found;
  }
  throw new Error('LocalizedText record without `en`');
}
