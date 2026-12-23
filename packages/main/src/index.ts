/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/main';

export {
  assemblePlugins,
  type AssemblePluginsInput,
  type PluginAssembly,
} from './assemble-plugins.js';
