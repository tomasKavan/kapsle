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
export type { ClientState } from './client-state.js';
export type { CallOptions } from './call-options.js';
export type { KapsleClient } from './kapsle-client.js';
export type { ProofNeed } from './proof-need.js';
export type { ClientConfig } from './client-config.js';
export type { ClientSocket } from './client-socket.js';
export type { ClientDeps } from './client-deps.js';
export { createClient } from './create-client.js';
export { ClientError } from './client-error.js';
export { covers } from './covers.js';
