import type { ExtensionContextsOptions } from './extension-contexts-options.js';
import type { ExtensionContexts } from './extension-contexts.js';

/** Builds what creates the extensions of an api, at its start, before its session host. */
export function createExtensionContexts(options: ExtensionContextsOptions): ExtensionContexts {
  return {
    create(id) {
      throw new Error(`NotImplemented: the context of '${id}' in api '${options.apiId}'`);
    },
  };
}
