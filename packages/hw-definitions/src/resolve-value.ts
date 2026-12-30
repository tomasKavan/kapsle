import type { Issue, PrimitiveFormat, Value, ValueSchema } from '@kapsle/module-sdk';

import { methodSchema, valueSchema } from './address-schema.js';
import { channelAddress } from './channel-address.js';
import type { ChannelContext } from './channel-context.js';
import { ENCODING_SIZE } from './encoding-size.js';
import type { Encoding } from './encoding.js';
import type { FirstAddress } from './first-address.js';
import { resolveWritten } from './parse-written.js';
import type { ResolvedAddress } from './resolved-address.js';
import type { ResolvedNode, ResolvedValueNode } from './resolved-node.js';
import { ruleIssue } from './rule-issue.js';
import type { Space } from './space.js';
import type { WrittenAddresses, WrittenValue } from './written-value.js';

/** What the `DeviceType` says about one value. */
export interface ValueKind {
  /** Of its primitive schema; `undefined` for a schema that no encoding fits. */
  readonly format: PrimitiveFormat | undefined;
  readonly writable: boolean;
}

// In the order a value is read from them (38 §4).
const SPACES: readonly Space[] = ['holdingReg', 'inputReg', 'coil', 'discreteInput'];

const NUMBERS: ReadonlySet<string> = new Set([
  ...['int8', 'int16', 'int32'],
  ...['uint8', 'uint16', 'uint32'],
  ...['float32', 'float64'],
]);

/** Of a primitive schema; no other one has a `format`, and no encoding fits it. */
export function formatOf(schema: ValueSchema): PrimitiveFormat | undefined {
  return { format: undefined, ...schema }.format;
}

export function isInteger(format: PrimitiveFormat | undefined): boolean {
  return /^u?int/.test(String(format));
}

export function isBoolOrNumber(format: PrimitiveFormat | undefined): boolean {
  return format === 'bool' || NUMBERS.has(String(format));
}

/** The addresses written for a value, in the order they are read from. */
function firstAddresses(written: WrittenAddresses): readonly FirstAddress[] {
  return SPACES.flatMap((space): FirstAddress[] => {
    const address = written[space];
    if (address === undefined) return [];
    return [{ space, encoding: 'bool', ...address }];
  });
}

/** The encoding against the schema type (38 §3.5). */
function fits(format: PrimitiveFormat | undefined, encoding: Encoding, scaled: boolean): boolean {
  if (!scaled) return format === encoding;
  return NUMBERS.has(String(format)) && NUMBERS.has(encoding);
}

/** The read and write address of one channel of a value (38 §4). */
export function resolveValue(
  context: ChannelContext,
  written: WrittenValue,
  path: Issue['path'],
  { format, writable }: ValueKind,
): ResolvedValueNode | undefined {
  const { scale } = written;
  const integer = isInteger(format);
  const addresses = firstAddresses(written).map((first): ResolvedAddress => {
    const { space, encoding } = first;
    if (!fits(format, encoding, scale !== undefined)) {
      const message = `${encoding} does not fit ${String(format)}`;
      context.issues.push(ruleIssue([...path, space], 'hw.encoding', message));
    }
    const at = channelAddress(first, context.channel);
    return { space, ...at, encoding, scale: scale ?? 1, integer };
  });
  if (writable) {
    for (const { space } of addresses) {
      if (space === 'inputReg' || space === 'discreteInput') {
        const message = `${space} cannot be written`;
        context.issues.push(ruleIssue([...path, space], 'hw.not-writable', message));
      }
    }
  }
  const read = readFrom(context, addresses);
  if (read === undefined) {
    context.issues.push(ruleIssue(path, 'hw.not-read', 'No address to read is inside a block'));
    return undefined;
  }
  const target = writable
    ? (addresses.find(({ space }) => space === 'coil') ??
      addresses.find(({ space }) => space === 'holdingReg'))
    : undefined;
  if (target === undefined) return { type: 'value', read };
  // Only the address that is read has a block.
  return { type: 'value', read, write: target.space === read.space ? read : target };
}

/** The first address whose value is inside one block, with the id of that block. */
function readFrom(
  { blocks }: ChannelContext,
  addresses: readonly ResolvedAddress[],
): ResolvedAddress | undefined {
  for (const address of addresses) {
    const end = address.addr + ENCODING_SIZE[address.encoding];
    const block = blocks.find(
      ({ type, start, count }) =>
        type === address.space && address.addr >= start && end <= start + count,
    );
    if (block !== undefined) return { ...address, blockId: block.id };
  }
  return undefined;
}

/** The node of a value of a primitive schema, from what is written for it. */
export function resolvePrimitive(
  context: ChannelContext,
  schema: ValueSchema,
  written: Value | undefined,
  path: Issue['path'],
  writable: boolean,
): ResolvedValueNode | undefined {
  const format = formatOf(schema);
  return resolveWritten(context, valueSchema, written, path, (parsed) => {
    if (parsed.scale !== undefined && format === 'bool') {
      context.issues.push(ruleIssue([...path, 'scale'], 'hw.encoding', 'A bool has no scale'));
    }
    return resolveValue(context, parsed, path, { format, writable });
  });
}

/** The node of a `method` field: its address is only written. */
export function resolveMethod(
  context: ChannelContext,
  written: unknown,
  path: Issue['path'],
): ResolvedNode | undefined {
  return resolveWritten(context, methodSchema, written, path, (parsed) => {
    // The shape holds exactly one address.
    const [node] = firstAddresses(parsed).map((first): ResolvedNode => {
      const { space, encoding } = first;
      const integer = encoding !== 'bool' && encoding !== 'float32';
      const at = channelAddress(first, context.channel);
      return { type: 'method', write: { space, ...at, encoding, scale: 1, integer } };
    });
    return node;
  });
}
