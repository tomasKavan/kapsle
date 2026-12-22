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
export type { Brand } from './brand.js';
export type { CalendarClock } from './calendar-clock.js';
export type { Clock } from './clock.js';
export type { Codec } from './codec.js';
export { deadlineFrom, remaining, signalFor, type Deadline } from './deadline.js';
export type { Level } from './level.js';
export type { Logger } from './logger.js';
export { millis, type Millis } from './millis.js';
export { resolveText } from './resolve-text.js';
export { scheduleRepeating, type OverrunPolicy, type RepeatingTask } from './scheduling.js';
export { SystemClock } from './system-clock.js';
export type { UnionOf } from './union-of.js';
export type { Infer, ValueType } from './value-type.js';
export { Values } from './values.js';
