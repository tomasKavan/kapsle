import type { Value } from '@kapsle/client';

import { membersOf } from './members-of.js';

/** A copy of `value` as wire data; an `undefined` member is left out, as in JSON. */
export function toValue(value: unknown): Value {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(toValue);
  return Object.fromEntries(
    [...membersOf(value)]
      .filter(([, member]) => member !== undefined)
      .map(([name, member]) => [name, toValue(member)]),
  );
}
