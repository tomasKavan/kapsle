import { SourceUnreachable } from '@kapsle/driver-kit';
import type { ResolvedAddress, ResolvedNode } from '@kapsle/hw-definitions';
import type { Value, ValueSchema } from '@kapsle/module-sdk';

import type { ScanCache } from './scan-cache.js';
import { derivedValue, schemaOf, variantNodes } from './schema-of.js';

/**
 * The wire value of one field, from the cache (12 §7); the caller applies the field's codec.
 *
 * @param used gets the block of every address read, in the order of the schema
 * @throws SourceUnreachable when a register has no value yet, or a mode code has no option
 */
export function decodeValue(
  schema: ValueSchema,
  node: ResolvedNode,
  cache: ScanCache,
  used: string[] = [],
): Value {
  switch (node.type) {
    case 'value':
      return read(node.read, cache, used);
    case 'struct': {
      const { fields } = schemaOf(schema, 'struct');
      const own: string[] = [];
      const entries = Object.entries(fields).flatMap(([name, field]): [string, Value][] => {
        const member = node.members[name];
        return name === 'polled' || member === undefined
          ? []
          : [[name, decodeValue(field, member, cache, own)]];
      });
      // Never in the YAML: the scan cache makes it (12 §3).
      if ('polled' in fields) entries.push(['polled', polled(own, cache)]);
      used.push(...own);
      return Object.fromEntries(entries);
    }
    case 'union': {
      const modeBlocks: string[] = [];
      const code = read(node.tag.read, cache, modeBlocks);
      const option = node.options.find((o) => o.code === code);
      if (option === undefined) {
        throw new SourceUnreachable(`no option for mode code ${String(code)}`);
      }
      const { variant } = option;
      const value = decodeVariant(schema, variant, variantNodes(node, variant), cache, used);
      // A union gives its members before its mode (12 §7).
      used.push(...modeBlocks);
      return value;
    }
    case 'fixed':
      return decodeVariant(schema, node.variant, node.members, cache, used);
    case 'derived': {
      const modeBlocks: string[] = [];
      const number = read(derivedValue(node, node.nonZero).read, cache, modeBlocks);
      const variant = number === 0 ? node.zero : node.nonZero;
      const value = decodeVariant(schema, variant, variantNodes(node, variant), cache, used);
      used.push(...modeBlocks);
      return value;
    }
    case 'method':
      throw new Error('a method has no value');
  }
}

/** The wire value of a union in `variant`: the tag and the members of the variant. */
function decodeVariant(
  schema: ValueSchema,
  variant: string,
  members: Readonly<Record<string, ResolvedNode>>,
  cache: ScanCache,
  used: string[],
): Value {
  const { tag, variants } = schemaOf(schema, 'union');
  const { fields } = schemaOf(variants[variant], 'struct');
  const entries = Object.entries(fields).flatMap(([name, field]): [string, Value][] => {
    const member = members[name];
    return member === undefined ? [] : [[name, decodeValue(field, member, cache, used)]];
  });
  return Object.fromEntries([[tag, variant], ...entries]);
}

function read(address: ResolvedAddress, cache: ScanCache, used: string[]): number | boolean {
  const value = cache.get(address);
  if (value === undefined) throw new SourceUnreachable('not read yet');
  if (address.blockId !== undefined) used.push(address.blockId);
  return value;
}

/** `readAt` of the first block; stale when any of them is (12 §7). */
function polled(blockIds: readonly string[], cache: ScanCache): Value {
  const statuses = blockIds.map((id) => cache.polledStatus(id));
  const [first] = statuses;
  if (first === undefined) throw new Error('a `polled` struct reads no register');
  // The wire form of a timestamp is whole epoch seconds (06 §2).
  return {
    readAt: Math.floor(first.readAt.getTime() / 1000),
    stale: statuses.some(({ stale }) => stale),
  };
}
