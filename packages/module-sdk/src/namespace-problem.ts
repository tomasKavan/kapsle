import type { Claim } from './claims-of.js';
import { namespaceOf } from './namespace-of.js';

/**
 * Why a claim breaks the namespace rules of a plugin package that is neither
 * built in nor `@kapsle/*` (04 §4), or `undefined`.
 */
export function namespaceProblem(
  claims: readonly Claim[],
  rules: {
    readonly own: readonly string[];
    readonly reserved: ReadonlySet<string>;
    /** By kind: where its ids hold their namespace. */
    readonly segments: ReadonlyMap<string, number | undefined>;
  },
): string | undefined {
  for (const { name, kind, label } of claims) {
    const segment = kind === undefined ? undefined : rules.segments.get(kind);
    const namespace = namespaceOf(name, segment);
    if (namespace === undefined) {
      return `${label} is unprefixed`;
    }
    if (rules.reserved.has(namespace)) {
      return `${label} is in the reserved namespace \`${namespace}\``;
    }
    if (!rules.own.includes(namespace)) {
      return `${label} is outside the package's \`namespaces\``;
    }
  }
  return undefined;
}
