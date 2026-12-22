/** A BCP 47 language tag: `en`, `cs`, `nb`. */
export type LanguageTag = string;

/** Text a module ships for a human. A plain string is English; a record always has `en`. */
export type LocalizedText = string | Readonly<Record<LanguageTag, string>>;
