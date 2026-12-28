import type { ResolvedNode } from '@kapsle/hw-definitions';

/** The ids of the blocks a node reads from, those of every variant of a union. */
export function blocksOf(node: ResolvedNode): readonly string[] {
  switch (node.type) {
    case 'value':
      return node.read.blockId === undefined ? [] : [node.read.blockId];
    case 'struct':
      return Object.values(node.members).flatMap(blocksOf);
    case 'union':
      return [
        ...blocksOf(node.tag),
        ...Object.values(node.variants).flatMap((members) =>
          Object.values(members).flatMap(blocksOf),
        ),
      ];
    case 'fixed':
      return Object.values(node.members).flatMap(blocksOf);
    case 'derived':
      return Object.values(node.variants).flatMap((members) =>
        Object.values(members).flatMap(blocksOf),
      );
    case 'method':
      return [];
  }
}
