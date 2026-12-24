import type { Value } from '@kapsle/module-sdk';

/** A YAML mapping: a value that is an object and no array. */
export type Mapping = Readonly<Record<string, Value>>;

export function isMapping(value: Value | undefined): value is Mapping {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
