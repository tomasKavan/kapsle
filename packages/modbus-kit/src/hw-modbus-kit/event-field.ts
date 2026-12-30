import type { Tail, Value } from '@kapsle/module-sdk';

/** A subscribeable field whose changes the kit emits (12 §9). */
export interface EventField {
  /** The tail of its device. */
  readonly device: Tail;
  readonly tail: Tail;
  readonly shape: 'reading' | 'channel';
  /** The blocks it reads from. */
  readonly blocks: ReadonlySet<string>;
  /** What a `GET` of the field answers. */
  read(): unknown;
  encode(value: unknown): Value;
  emit(value: unknown): void;
}
