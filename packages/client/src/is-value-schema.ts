import { isValueObject } from './is-value-object.js';
import type { Value } from './value.js';
import type { PrimitiveFormat } from './value-schema.js';

// A record, so that a format added to the type cannot be forgotten here.
const FORMATS: Readonly<Record<PrimitiveFormat, true>> = {
  bool: true,
  string: true,
  bytes: true,
  int8: true,
  int16: true,
  int32: true,
  int64: true,
  uint8: true,
  uint16: true,
  uint32: true,
  uint64: true,
  float32: true,
  float64: true,
  timestamp: true,
  tlv8: true,
  json: true,
  text: true,
  schema: true,
};

/** Whether a value has the structure of a `ValueSchema`. Annotations and limits are not checked. */
export function isValueSchema(value: Value): boolean {
  if (!isValueObject(value)) return false;
  const { type, format, items, values, fields, tag, variants } = value;
  if (typeof type !== 'string') return false;
  switch (type) {
    case 'primitive':
      return typeof format === 'string' && Object.hasOwn(FORMATS, format);
    case 'array':
      return items !== undefined && isValueSchema(items);
    case 'record':
      return values !== undefined && isValueSchema(values);
    case 'struct':
      return fields !== undefined && areValueSchemas(fields);
    case 'union':
      return typeof tag === 'string' && variants !== undefined && areValueSchemas(variants);
    case 'void':
      return true;
    default:
      return false;
  }
}

function areValueSchemas(value: Value): boolean {
  return isValueObject(value) && Object.values(value).every(isValueSchema);
}
