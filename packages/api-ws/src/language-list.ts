import type { LanguageTag, Value } from '@kapsle/module-sdk';

/** More tags of a session are dropped (32 §2). */
const MAX_TAGS = 8;

/** The list that resolves nothing (32 §2). */
export const EVERY_LANGUAGE: readonly LanguageTag[] = ['*'];

function isTag(tag: unknown): tag is LanguageTag {
  if (typeof tag !== 'string') return false;
  try {
    new Intl.Locale(tag);
    return true;
  } catch {
    // `Intl` has no other way to say that a tag is malformed
    return false;
  }
}

/**
 * The list a client asked for with `lang`: one tag or an array of them, or `*`. `undefined` when
 * it names no language.
 */
export function requestedLanguages(lang: Value | undefined): readonly LanguageTag[] | undefined {
  const given: readonly unknown[] = Array.isArray(lang) ? lang : [lang];
  if (given.length === 1 && given[0] === '*') return EVERY_LANGUAGE;
  const tags = given.filter(isTag).slice(0, MAX_TAGS);
  return tags.length === 0 ? undefined : tags;
}

/** The tags of an `Accept-Language` header, by `q`; its `*` is ignored. */
export function acceptedLanguages(header = ''): readonly LanguageTag[] | undefined {
  const ranges = header.split(',').map((range) => {
    const [tag = '', ...parameters] = range.split(';').map((part) => part.trim());
    const weight = parameters.find((parameter) => parameter.startsWith('q='));
    return { tag, q: weight === undefined ? 1 : Number(weight.slice(2)) };
  });
  // `q=0` says "not this one"; a `q` that is no number fails the comparison too
  const tags = ranges
    .filter(({ tag, q }) => q > 0 && isTag(tag))
    .toSorted((a, b) => b.q - a.q)
    .map(({ tag }) => tag)
    .slice(0, MAX_TAGS);
  return tags.length === 0 ? undefined : tags;
}
