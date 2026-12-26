import type { DevicePlugin, DeviceType, ReadingType } from '@kapsle/module-sdk';

import { SystemInfo } from './system-info.js';
import { SystemLoad } from './system-load.js';
import { SystemNetwork } from './system-network.js';

// The `device` plugins of 17 §2: the manifest names each by its export.

/** A device that is one `reading`. */
export type SystemDevice<T> = DeviceType<{ readonly '@': ReadingType<T> }>;

export const infoDevice: DevicePlugin<SystemDevice<SystemInfo>['fields']> = ({ device, reading }) =>
  device('info', { '@': reading(SystemInfo, { subscribe: false }) });

export const loadDevice: DevicePlugin<SystemDevice<SystemLoad>['fields']> = ({ device, reading }) =>
  device('load', { '@': reading(SystemLoad, { subscribe: true }) });

export const networkDevice: DevicePlugin<SystemDevice<SystemNetwork>['fields']> = ({
  device,
  reading,
}) => device('network', { '@': reading(SystemNetwork, { subscribe: true }) });
