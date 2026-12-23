import { claimsOf } from './claims-of.js';
import type { KapsleBlock } from './kapsle-block.js';

/**
 * The packages that lose an id, a kind or a namespace to another one (04 §4, §7),
 * each with why. A built-in one is among them only against another built-in one.
 */
export function findConflicts<
  P extends { readonly name: string; readonly source: string; readonly block: KapsleBlock },
>(packages: readonly P[]): ReadonlyMap<P, string> {
  const claimed = new Map<string, { readonly label: string; readonly by: P[] }>();
  const claim = (key: string, label: string, by: P): void => {
    const known = claimed.get(key);
    if (known === undefined) {
      claimed.set(key, { label, by: [by] });
    } else {
      known.by.push(by);
    }
  };

  for (const pkg of packages) {
    for (const { key, label } of claimsOf(pkg.block)) {
      claim(key, label, pkg);
    }
    // built-ins and `@kapsle/*` packages have no `namespaces` of their own
    if (pkg.source !== 'builtin' && !pkg.name.startsWith('@kapsle/')) {
      for (const namespace of new Set(pkg.block.namespaces)) {
        claim(`namespace ${namespace}`, `namespace \`${namespace}\``, pkg);
      }
    }
  }

  const conflicts = new Map<P, string>();
  for (const { label, by } of claimed.values()) {
    if (by.length < 2) {
      continue;
    }
    const builtIns = by.filter((pkg) => pkg.source === 'builtin');
    const losers = builtIns.length === 1 ? by.filter((pkg) => pkg.source !== 'builtin') : by;
    for (const loser of losers) {
      const others = by.filter((pkg) => pkg !== loser).map((pkg) => `\`${pkg.name}\``);
      conflicts.set(loser, `${label} is also claimed by ${others.join(', ')}`);
    }
  }
  return conflicts;
}
