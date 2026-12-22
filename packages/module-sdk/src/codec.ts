import type { Value } from '@kapsle/client';

/** The code half of a value type (06 §2). It never crosses a boundary. */
export interface Codec<T> {
  decode(wire: Value): T;
  encode(value: T): Value;
  /** `checkValue(schema, wire).length === 0`, so advisory (06 §5). */
  validate(wire: Value): boolean;
}
