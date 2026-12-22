import { isValueArray } from './is-value-array.js';
import { isValueObject } from './is-value-object.js';
import { isValueSchema } from './is-value-schema.js';
import type { IssueMessageRequest } from './issue-message.js';
import type { Value } from './value.js';
import type { PrimitiveSchema } from './value-schema.js';

type Bound = number | bigint;
type Range = readonly [min: Bound, max: Bound];

// IEEE 754 binary32: the largest finite value, (2 - 2^-23) * 2^127.
const FLOAT32_MAX = (2 - 2 ** -23) * 2 ** 127;

const UINT32: Range = [0, 2 ** 32 - 1];

/** What is wrong with a leaf value; `binding` adds the schema's limits to the format's own. */
export function checkPrimitive(
  schema: PrimitiveSchema,
  wire: Value,
  binding: boolean,
): IssueMessageRequest[] {
  switch (schema.format) {
    case 'bool':
      return typeof wire === 'boolean' ? checkEnum(schema, wire, binding) : wrongType();
    case 'string':
      return typeof wire === 'string' ? checkString(schema, wire, binding) : wrongType();
    case 'bytes':
    case 'tlv8':
      return checkBase64(schema, wire, binding);
    case 'int8':
      return checkInteger(schema, wire, binding, [-(2 ** 7), 2 ** 7 - 1]);
    case 'int16':
      return checkInteger(schema, wire, binding, [-(2 ** 15), 2 ** 15 - 1]);
    case 'int32':
      return checkInteger(schema, wire, binding, [-(2 ** 31), 2 ** 31 - 1]);
    case 'uint8':
      return checkInteger(schema, wire, binding, [0, 2 ** 8 - 1]);
    case 'uint16':
      return checkInteger(schema, wire, binding, [0, 2 ** 16 - 1]);
    case 'uint32':
    case 'timestamp':
      return checkInteger(schema, wire, binding, UINT32);
    case 'int64':
      return checkBigInteger(schema, wire, binding, [-(2n ** 63n), 2n ** 63n - 1n]);
    case 'uint64':
      return checkBigInteger(schema, wire, binding, [0n, 2n ** 64n - 1n]);
    case 'float32':
      return checkNumber(schema, wire, binding, [-FLOAT32_MAX, FLOAT32_MAX]);
    case 'float64':
      return checkNumber(schema, wire, binding, [-Number.MAX_VALUE, Number.MAX_VALUE]);
    case 'json':
      return isJson(wire) ? checkEnum(schema, wire, binding) : wrongType();
    case 'text':
      return isText(wire) ? [] : wrongType();
    case 'schema':
      return isValueSchema(wire) ? [] : wrongType();
  }
}

function wrongType(): IssueMessageRequest[] {
  return [{ code: 'type' }];
}

function checkString(
  schema: PrimitiveSchema,
  wire: string,
  binding: boolean,
): IssueMessageRequest[] {
  const found = checkEnum(schema, wire, binding);
  if (!binding) return found;
  const { maxLength, pattern } = schema;
  if (maxLength !== undefined && wire.length > maxLength) {
    found.push({ code: 'max-length', limit: maxLength });
  }
  if (pattern !== undefined && !new RegExp(`^(?:${pattern})$`).test(wire)) {
    found.push({ code: 'pattern' });
  }
  return found;
}

function checkBase64(
  schema: PrimitiveSchema,
  wire: Value,
  binding: boolean,
): IssueMessageRequest[] {
  if (typeof wire !== 'string' || wire.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(wire)) {
    return wrongType();
  }
  const found = checkEnum(schema, wire, binding);
  const padding = wire.endsWith('==') ? 2 : wire.endsWith('=') ? 1 : 0;
  const decodedLength = (wire.length / 4) * 3 - padding;
  if (binding && schema.maxLength !== undefined && decodedLength > schema.maxLength) {
    found.push({ code: 'max-length', limit: schema.maxLength });
  }
  return found;
}

function checkInteger(
  schema: PrimitiveSchema,
  wire: Value,
  binding: boolean,
  range: Range,
): IssueMessageRequest[] {
  return Number.isInteger(wire) ? checkNumber(schema, wire, binding, range) : wrongType();
}

function checkNumber(
  schema: PrimitiveSchema,
  wire: Value,
  binding: boolean,
  range: Range,
): IssueMessageRequest[] {
  if (typeof wire !== 'number' || !Number.isFinite(wire)) return wrongType();
  return [...checkRange(schema, wire, binding, range), ...checkEnum(schema, wire, binding)];
}

function checkBigInteger(
  schema: PrimitiveSchema,
  wire: Value,
  binding: boolean,
  range: Range,
): IssueMessageRequest[] {
  const value = typeof wire === 'string' ? toBigInt(wire) : undefined;
  if (value === undefined) return wrongType();
  const found = checkRange(schema, value, binding, range);
  const { enumValues } = schema;
  if (binding && enumValues !== undefined && !enumValues.some((e) => toBigInt(e) === value)) {
    found.push({ code: 'enum' });
  }
  return found;
}

/** `BigInt` alone also takes `''`, `' 1'` and `'0x10'`. */
function toBigInt(value: string | number): bigint | undefined {
  const integer = typeof value === 'number' ? Number.isInteger(value) : /^-?[0-9]+$/.test(value);
  return integer ? BigInt(value) : undefined;
}

/** One bound per side: the tighter of the format's and, when binding, the schema's. */
function checkRange(
  schema: PrimitiveSchema,
  value: Bound,
  binding: boolean,
  [formatMin, formatMax]: Range,
): IssueMessageRequest[] {
  const min =
    binding && schema.min !== undefined && schema.min > formatMin ? schema.min : formatMin;
  const max =
    binding && schema.max !== undefined && schema.max < formatMax ? schema.max : formatMax;
  if (value < min) return [{ code: 'min', limit: min }];
  if (value > max) return [{ code: 'max', limit: max }];
  return [];
}

function checkEnum(schema: PrimitiveSchema, wire: Value, binding: boolean): IssueMessageRequest[] {
  const { enumValues } = schema;
  if (!binding || enumValues === undefined || enumValues.some((e) => e === wire)) return [];
  return [{ code: 'enum' }];
}

function isJson(value: Value): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (isValueArray(value)) return value.every(isJson);
  return !isValueObject(value) || Object.values(value).every(isJson);
}

function isText(value: Value): boolean {
  if (typeof value === 'string') return true;
  return (
    isValueObject(value) &&
    Object.hasOwn(value, 'en') &&
    Object.values(value).every((text) => typeof text === 'string')
  );
}
