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
export type { Method } from './method.js';
export type { ErrorKind } from './error-kind.js';
export type { ResponseError } from './response-error.js';
export type { ApiAddress } from './api-address.js';
export type { ClientHello } from './client-hello.js';
export type { ServerHello } from './server-hello.js';
export type { Limits } from './limits.js';
export type { Control } from './control.js';
export type { WireRequest } from './wire-request.js';
export type { WireProof } from './wire-proof.js';
export type { WireResponse } from './wire-response.js';
export type { WireEvent } from './wire-event.js';
export type { WireError } from './wire-error.js';
