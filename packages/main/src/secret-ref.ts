import type { Value } from '@kapsle/module-sdk';

import { isMapping } from './mapping.js';

/** `{ $secret: name }`, what stands for a value that is not shown (03 §4). */
export function isSecretRef(value: Value): value is { readonly $secret: string } {
  return (
    isMapping(value) && Object.keys(value).length === 1 && typeof value['$secret'] === 'string'
  );
}
