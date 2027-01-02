import type { PrimitiveFormat, Value } from '@kapsle/client';

import { fromLocalDateTime } from './local-date-time.js';

const INTEGER = /^[+-]?\d+$/;
// `Number` alone also takes `''` and `0x10`
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** The value of a typed text. One that cannot be read stays a text, and `checkValue` refuses it. */
export function readText(format: PrimitiveFormat, text: string): Value {
  const trimmed = text.trim();
  switch (format) {
    case 'int8':
    case 'int16':
    case 'int32':
    case 'uint8':
    case 'uint16':
    case 'uint32':
    case 'float32':
    case 'float64':
      return DECIMAL.test(trimmed) ? Number(trimmed) : text;
    case 'int64':
    case 'uint64':
      return INTEGER.test(trimmed) ? BigInt(trimmed.replace('+', '')).toString() : text;
    case 'timestamp':
      return fromLocalDateTime(trimmed) ?? text;
    case 'bytes':
    case 'tlv8':
      return trimmed;
    case 'bool':
    case 'string':
    case 'text':
    case 'json':
    case 'schema':
      return text;
  }
}

// what `JSON.parse` gives is always one
const isValue = (parsed: unknown): parsed is Value => parsed !== undefined;

/** The value of a JSON text; `undefined` when it is no JSON. */
export function readJson(text: string): Value | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return isValue(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}
