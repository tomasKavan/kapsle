import type { PluginRegistry } from './plugin-registry.js';
import type { ValuesApi } from './values-api.js';

/** What every factory receives, whatever the kind of its plugin (04 §5.1a). */
export interface CoreKit {
  readonly Values: ValuesApi;
  /** This process's registry. */
  readonly plugins: PluginRegistry;
}
