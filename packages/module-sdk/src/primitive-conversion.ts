import { Buffer } from 'node:buffer';
import type { PrimitiveFormat } from '@kapsle/client';

import type { Conversion } from './create-value-type.js';
import { toValue } from './to-value.js';

const MILLIS_PER_SECOND = 1000;

const asIs: Conversion = { decode: (wire) => wire, encode: toValue };

const bigInteger: Conversion = {
  decode: (wire) => {
    if (typeof wire !== 'string') throw new Error('not a decimal string');
    return BigInt(wire);
  },
  encode: (value) => {
    if (typeof value !== 'bigint') throw new Error('not a bigint');
    return value.toString();
  },
};

const base64: Conversion = {
  decode: (wire) => {
    if (typeof wire !== 'string') throw new Error('not a base64 string');
    // A plain copy: a `Buffer` may be a view into Node's shared pool.
    return new Uint8Array(Buffer.from(wire, 'base64'));
  },
  encode: (value) => {
    if (!(value instanceof Uint8Array)) throw new Error('not a Uint8Array');
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64');
  },
};

const epochSeconds: Conversion = {
  decode: (wire) => {
    if (typeof wire !== 'number') throw new Error('not epoch seconds');
    return new Date(wire * MILLIS_PER_SECOND);
  },
  encode: (value) => {
    if (!(value instanceof Date)) throw new Error('not a Date');
    return toValue(Math.floor(value.getTime() / MILLIS_PER_SECOND));
  },
};

/** How each leaf format of 06 §2 crosses the wire. */
export const primitiveConversion: Readonly<Record<PrimitiveFormat, Conversion>> = {
  bool: asIs,
  string: asIs,
  bytes: base64,
  int8: asIs,
  int16: asIs,
  int32: asIs,
  int64: bigInteger,
  uint8: asIs,
  uint16: asIs,
  uint32: asIs,
  uint64: bigInteger,
  float32: asIs,
  float64: asIs,
  timestamp: epochSeconds,
  tlv8: base64,
  json: asIs,
  text: asIs,
  schema: asIs,
};
