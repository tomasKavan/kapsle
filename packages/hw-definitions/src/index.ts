/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/hw-definitions';

export type { Census } from './census.js';
export type { Group } from './group.js';
export type { HwDefinition } from './hw-definition.js';
export type { HwDefinitionPlugin } from './hw-definition-plugin.js';
export type { Identifies } from './identifies.js';
export { hwDefinitionKind } from './kinds.js';
export { loadDefinition } from './load-definition.js';
export type { Loaded } from './loaded.js';
export type { LoaderDeps } from './loader-deps.js';
export type { RawFeature } from './raw-feature.js';
export type { ResolvedBlock } from './resolved-block.js';
export type { Space } from './space.js';
export type { UnresolvedDefinition } from './unresolved-definition.js';
