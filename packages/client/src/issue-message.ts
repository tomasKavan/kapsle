import type { IssueCode } from './issue.js';
import type { LocalizedText } from './localized-text.js';

/** A code and what its message names. A `rule` issue brings its own message. */
export type IssueMessageRequest =
  | { readonly code: 'min' | 'max' | 'max-length'; readonly limit: number | bigint }
  | { readonly code: Exclude<IssueCode, 'min' | 'max' | 'max-length' | 'rule'> };

/** The message of an issue code. */
export function issueMessage(request: IssueMessageRequest): LocalizedText {
  switch (request.code) {
    case 'required':
      return 'Required';
    case 'type':
      return 'Wrong type';
    case 'union-tag':
      return 'Missing or unknown variant';
    case 'unknown-field':
      return 'Unknown field';
    case 'min':
      return `At least ${String(request.limit)}`;
    case 'max':
      return `At most ${String(request.limit)}`;
    case 'max-length':
      return `Length at most ${String(request.limit)}`;
    case 'pattern':
      return 'Wrong format';
    case 'enum':
      return 'Not an allowed value';
    case 'sensitive-missing':
      return 'Secret value is missing';
  }
}
