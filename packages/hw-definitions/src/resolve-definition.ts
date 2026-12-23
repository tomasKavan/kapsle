import type { DeviceType, EndpointType, OptionalEndpointType } from '@kapsle/module-sdk';

import type { Loaded } from './loaded.js';
import type { ResolvedDefinition } from './resolved-definition.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

/**
 * Checks the features against their `DeviceType`s and computes every address (38 §4–§6).
 *
 * @param types keyed by kind
 */
export function resolveDefinition(
  def: UnresolvedDefinition,
  types: ReadonlyMap<
    string,
    DeviceType<Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>>
  >,
): Loaded<ResolvedDefinition> {
  throw new Error(`NotImplemented: ${def.id} with ${String(types.size)} types`);
}
