import type { LocalizedText } from './localized-text.js';

/** Why a value is wrong (06 §5). */
export type IssueCode =
  | 'required'
  | 'type'
  | 'union-tag'
  | 'unknown-field'
  | 'min'
  | 'max'
  | 'max-length'
  | 'pattern'
  | 'enum'
  | 'sensitive-missing' // main's only
  | 'rule'; // main's only

/** One thing wrong with a value. */
export interface Issue {
  /** Empty for the value itself; else member names and array indexes. */
  readonly path: readonly (string | number)[];
  readonly code: IssueCode;
  readonly message: LocalizedText;
  /** Code `rule` only: the rule's id. */
  readonly rule?: string;
}
