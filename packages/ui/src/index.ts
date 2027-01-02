/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/ui';

export type { InspectorConfig } from './inspector-config.js';
export { inspectorPlugin } from './inspector-plugin.js';
export {
  inspectorAppKind,
  inspectorConfigKind,
  inspectorDriverKind,
  inspectorExtensionKind,
} from './inspector-kinds.js';
