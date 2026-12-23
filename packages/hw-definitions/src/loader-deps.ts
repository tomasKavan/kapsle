import type { PluginRegistry } from '@kapsle/module-sdk';

/** What the loader reads from (38 §5). */
export interface LoaderDeps {
  readonly plugins: PluginRegistry;
  /** `custom/` definitions are under `<configDir>/hw_definitions/`. */
  readonly configDir: string;
  readonly readFile: (path: string) => Promise<string>;
}
