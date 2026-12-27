import { SourceUnreachable } from '@kapsle/driver-kit';
import type { ResolvedAddress, ResolvedNode } from '@kapsle/hw-definitions';
import type { Value, ValueSchema } from '@kapsle/module-sdk';

import type { ScanCache } from './scan-cache.js';
import { schemaOf, variantNodes } from './schema-of.js';

/**
 * The wire value of one field, from the cache (12 §7); the caller applies the field's codec.
 *
 * @throws SourceUnreachable when a register has no value yet, or a mode code has no option
 */
export function decodeValue(schema: ValueSchema, node: ResolvedNode, cache: ScanCache): Value {
  switch (node.type) {
    case 'value':
      return read(node.read, cache);
    case 'struct':
      return Object.fromEntries(
        Object.entries(schemaOf(schema, 'struct').fields).flatMap(
          ([name, field]): [string, Value][] => {
            // Never in the YAML: the scan cache makes it (12 §3).
            if (name === 'polled') return [[name, polled(node, cache)]];
            const member = node.members[name];
            return member === undefined ? [] : [[name, decodeValue(field, member, cache)]];
          },
        ),
      );
    case 'union': {
      const { tag, variants } = schemaOf(schema, 'union');
      const code = read(node.tag.read, cache);
      const option = node.options.find((o) => o.code === code);
      if (option === undefined) {
        throw new SourceUnreachable(`no option for mode code ${String(code)}`);
      }
      const { fields } = schemaOf(variants[option.variant], 'struct');
      const members = variantNodes(node, option.variant);
      return Object.fromEntries([
        [tag, option.variant],
        ...Object.entries(fields).flatMap(([name, field]): [string, Value][] => {
          const member = members[name];
          return member === undefined ? [] : [[name, decodeValue(field, member, cache)]];
        }),
      ]);
    }
    case 'method':
      throw new Error('a method has no value');
  }
}

function read(address: ResolvedAddress, cache: ScanCache): number | boolean {
  const value = cache.get(address);
  if (value === undefined) throw new SourceUnreachable('not read yet');
  return value;
}

function polled(node: ResolvedNode, cache: ScanCache): Value {
  const blockId = firstBlockId(node);
  if (blockId === undefined) throw new Error('a `polled` struct reads no register');
  const { readAt, stale } = cache.polledStatus(blockId);
  // The wire form of a timestamp is whole epoch seconds (06 §2).
  return { readAt: Math.floor(readAt.getTime() / 1000), stale };
}

/** The block of the first read address, depth first. */
function firstBlockId(node: ResolvedNode): string | undefined {
  switch (node.type) {
    case 'value':
      return node.read.blockId;
    case 'union':
      return node.tag.read.blockId;
    case 'struct':
      for (const member of Object.values(node.members)) {
        const blockId = firstBlockId(member);
        if (blockId !== undefined) return blockId;
      }
      return undefined;
    case 'method':
      return undefined;
  }
}
