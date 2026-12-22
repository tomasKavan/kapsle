/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/client';

export { checkValue } from './check-value.js';
export type { Issue, IssueCode } from './issue.js';
export { issueMessage, type IssueMessageRequest } from './issue-message.js';
export type { LanguageTag, LocalizedText } from './localized-text.js';
export type {
  Annotations,
  ArraySchema,
  PrimitiveFormat,
  PrimitiveSchema,
  RecordSchema,
  Semantics,
  StructSchema,
  UnionSchema,
  ValueSchema,
  VoidSchema,
} from './value-schema.js';
export type { Value } from './value.js';
