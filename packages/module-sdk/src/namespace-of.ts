/**
 * The namespace of an id or a kind name (04 §4): the part before its first `.`,
 * or with a `segment`, that `/`-separated part, counted from 1. `undefined` when
 * it is unprefixed.
 */
export function namespaceOf(id: string, segment?: number): string | undefined {
  if (segment !== undefined) {
    return id.split('/')[segment - 1];
  }
  const dot = id.indexOf('.');
  return dot > 0 ? id.slice(0, dot) : undefined;
}
