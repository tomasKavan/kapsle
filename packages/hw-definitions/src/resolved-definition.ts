import type { ResolvedFeature } from './resolved-feature.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

/** A definition checked against its `DeviceType`s, with every address computed (38 §5). */
export type ResolvedDefinition = Omit<UnresolvedDefinition, 'features'> & {
  readonly features: readonly ResolvedFeature[];
};
