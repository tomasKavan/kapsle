/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/module-sdk';

export {
  checkValue,
  issueMessage,
  type Annotations,
  type ArraySchema,
  type Issue,
  type IssueCode,
  type IssueMessageRequest,
  type LanguageTag,
  type LocalizedText,
  type PrimitiveFormat,
  type PrimitiveSchema,
  type RecordSchema,
  type Semantics,
  type StructSchema,
  type UnionSchema,
  type Value,
  type ValueSchema,
  type VoidSchema,
} from '@kapsle/client';
export type { Actor } from './actor.js';
export type { Codec } from './codec.js';
export { resolveText } from './resolve-text.js';
export type { UnionOf } from './union-of.js';
export type { Infer, ValueType } from './value-type.js';
export { Values } from './values.js';
