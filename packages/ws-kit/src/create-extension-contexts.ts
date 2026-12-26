import { ContextRegistry } from './context-registry.js';
import type { ExtensionContextsOptions } from './extension-contexts-options.js';
import type { ExtensionContexts } from './extension-contexts.js';

/** Builds what creates the extensions of an api, at its start, before its session host. */
export function createExtensionContexts(options: ExtensionContextsOptions): ExtensionContexts {
  return new ContextRegistry(options);
}
