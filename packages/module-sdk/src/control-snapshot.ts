import type { ConfigReading } from './config-reading.js';
import type { InstanceInfo } from './instance-info.js';
import type { InstanceKey } from './instance-key.js';
import type { PluginSettings } from './plugin-settings.js';

/** What `main` tells the `main` driver (03 §2.2). */
export type ControlSnapshot = {
  /** Holds no secret (03 §4), and neither does `instances`. */
  config: ConfigReading;
  instances: readonly InstanceInfo[];
  plugins: PluginSettings;
  /**
   * The plugins nested in each entry `config` shows, at any depth (04 §8). An entry without one
   * has no key.
   */
  nested: Readonly<Record<InstanceKey, readonly { kind: string; id: string }[]>>;
  /** Revisions whose copy still holds a plain value of a `sensitive` member (03 §4). */
  unmoved?: readonly number[];
};
