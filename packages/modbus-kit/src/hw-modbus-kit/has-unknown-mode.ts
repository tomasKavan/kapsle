import type { ResolvedNode } from '@kapsle/hw-definitions';

import type { ScanCache } from './scan-cache.js';
import { variantNodes } from './schema-of.js';

/** Whether a mode register of `node` holds a code without an option (12 §9). */
export function hasUnknownMode(node: ResolvedNode, cache: ScanCache): boolean {
  switch (node.type) {
    case 'struct':
      return Object.values(node.members).some((member) => hasUnknownMode(member, cache));
    case 'union': {
      const code = cache.get(node.tag.read);
      if (code === undefined) return false;
      const option = node.options.find((o) => o.code === code);
      if (option === undefined) return true;
      return Object.values(variantNodes(node, option.variant)).some((member) =>
        hasUnknownMode(member, cache),
      );
    }
    case 'fixed':
      return Object.values(node.members).some((member) => hasUnknownMode(member, cache));
    // Every number names a variant.
    case 'derived':
    case 'value':
    case 'method':
      return false;
  }
}
