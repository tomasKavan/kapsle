import type { PluginMeta } from '@kapsle/module-sdk';

/** What an `hw-definition` plugin's factory returns (04 §5.1). */
export interface HwDefinition {
  readonly meta: PluginMeta;
  /** The definition file, relative to the package root and inside it. */
  readonly file: string;
}
