import { checkValue, type Value, type ValueSchema } from '@kapsle/client';

import type { ValueType } from './value-type.js';

/** The two directions between wire data, already checked, and the decoded value. */
export interface Conversion {
  decode(wire: Value): unknown;
  encode(value: unknown): Value;
}

/**
 * Pairs a schema with its codec. `decode` checks the wire first, so what `convert` returns is a `T`;
 * the overload states that once, where the compiler cannot derive it from the schema.
 */
export function createValueType<T>(schema: ValueSchema, convert: Conversion): ValueType<T>;
export function createValueType(schema: ValueSchema, convert: Conversion): ValueType<unknown> {
  const validate = (wire: Value): boolean => checkValue(schema, wire).length === 0;
  return {
    schema,
    codec: {
      validate,
      decode: (wire) => {
        if (!validate(wire)) throw new Error('decode of a value its schema does not accept');
        return convert.decode(wire);
      },
      encode: (value) => convert.encode(value),
    },
  };
}
