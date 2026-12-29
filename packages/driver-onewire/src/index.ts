/** This package's own npm name. */
export const packageName: string = '@kapsle/driver-onewire';

export type {
  AdoptedOnewireDevice,
  OnewireRemoveArgs,
  OnewireStoreArgs,
} from './adopted-onewire-device.js';
export type { OnewireCandidate } from './onewire-candidate.js';
export type { OnewireConfig, OnewireInterval, OnewireTransportConfig } from './onewire-config.js';
export type { OnewireDeps } from './onewire-deps.js';
export { createOnewirePlugin, onewirePlugin } from './onewire-plugin.js';
export type { OwserverClient } from './owserver-client.js';
