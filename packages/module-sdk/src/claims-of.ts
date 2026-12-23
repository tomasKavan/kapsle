import type { KapsleBlock } from './kapsle-block.js';

/** A name a package takes: a kind it defines, or the id of a plugin it contributes. */
export interface Claim {
  readonly name: string;
  /** The kind of a plugin id; left out for a defined kind. */
  readonly kind?: string;
  /** Equal for two claims that exclude each other. */
  readonly key: string;
  /** For a `detail`. */
  readonly label: string;
}

export function claimsOf(block: KapsleBlock): readonly Claim[] {
  const kinds = (block.defines ?? []).map(({ kind }) => ({
    name: kind,
    key: JSON.stringify([kind]),
    label: `kind \`${kind}\``,
  }));
  const ids = (block.contributes ?? []).map(({ kind, id }) => ({
    name: id,
    kind,
    key: JSON.stringify([kind, id]),
    label: `id \`${id}\` of kind \`${kind}\``,
  }));
  return [...kinds, ...ids];
}
