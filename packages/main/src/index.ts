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
export {
  createInstanceLogger,
  type InstanceLoggerOptions,
  type PostLogMessage,
} from './instance-logger.js';
export type { LogMessage } from './log-message.js';
export {
  createLogSinks,
  type LoggingSettings,
  type LogSinks,
  type LogSinksDeps,
  type LogSource,
} from './log-sinks.js';
export type { Placement } from './placement.js';
export { promoteGeneration, type PromoteGenerationInput } from './promote-generation.js';
export { resolveUserRoot } from './resolve-user-root.js';
