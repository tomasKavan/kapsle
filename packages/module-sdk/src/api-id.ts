import type { Brand } from './brand.js';
import { notImplemented } from './not-implemented.js';

/** The key of an instance under `apis:`. */
export type ApiId = Brand<string, 'ApiId'>;

/**
 * The only way to make an `ApiId`.
 *
 * @throws RangeError when `value` is not an instance id (02 §7)
 */
export function apiId(value: string): ApiId {
  return notImplemented(value);
}
