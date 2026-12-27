import type { ConfigReading } from './config-reading.js';
import type { InstanceInfo } from './instance-info.js';
import type { PluginSettings } from './plugin-settings.js';

/** What `main` tells the `main` driver (03 §2.2). */
export type ControlSnapshot = {
  /** Holds no secret (03 §4), and neither does `instances`. */
  config: ConfigReading;
  instances: readonly InstanceInfo[];
  plugins: PluginSettings;
  /** Revisions whose copy still holds a plain value of a `sensitive` member (03 §4). */
  unmoved?: readonly number[];
};
