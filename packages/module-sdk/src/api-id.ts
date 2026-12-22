import type { Brand } from './brand.js';
import { isInstanceId } from './instance-id.js';

/** The key of an instance under `apis:`. */
export type ApiId = Brand<string, 'ApiId'>;

function isApiId(value: string): value is ApiId {
  return isInstanceId(value);
}

/**
 * The only way to make an `ApiId`.
 *
 * @throws RangeError when `value` is not an instance id (02 §7)
 */
export function apiId(value: string): ApiId {
  if (!isApiId(value)) throw new RangeError(`not an instance id: ${JSON.stringify(value)}`);
  return value;
}
