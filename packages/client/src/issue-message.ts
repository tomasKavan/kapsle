import type { IssueCode } from './issue.js';
import type { LocalizedText } from './localized-text.js';

/** A code and what its message names. A `rule` issue brings its own message. */
export type IssueMessageRequest =
  | { readonly code: 'min' | 'max' | 'max-length'; readonly limit: number | bigint }
  | { readonly code: Exclude<IssueCode, 'min' | 'max' | 'max-length' | 'rule'> };

/** The message of an issue code. */
export function issueMessage(request: IssueMessageRequest): LocalizedText {
  throw new Error(`NotImplemented: issueMessage ${request.code}`);
}
