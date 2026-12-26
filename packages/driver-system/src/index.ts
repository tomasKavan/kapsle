/** This package's own npm name. */
export const packageName: string = '@kapsle/driver-system';

export type { LogSourceConfig, SystemConfig } from './system-config.js';
export type { SystemDeps } from './system-deps.js';
export type { FsStats, HostAddress, HostResult, SystemHost } from './system-host.js';
export { SystemInfo } from './system-info.js';
export { SystemLoad } from './system-load.js';
export { SystemNetwork } from './system-network.js';
export { createSystemPlugin, systemPlugin } from './system-plugin.js';
