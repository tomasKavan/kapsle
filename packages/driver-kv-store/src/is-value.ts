import type { Value } from '@kapsle/module-sdk';

// Only for what came out of `JSON.parse` or a `json` codec, so whatever is there is a `Value`.
export function isValue(data: unknown): data is Value {
  return data !== undefined;
}
