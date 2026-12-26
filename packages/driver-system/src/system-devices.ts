import type { DevicePlugin, DeviceType, MethodType, ReadingType } from '@kapsle/module-sdk';

import { SystemInfo } from './system-info.js';
import { SystemLoad } from './system-load.js';
import { LogPage, LogQuery } from './system-log.js';
import { SystemNetwork } from './system-network.js';
import { Process } from './system-process.js';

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

/** A device that is one `method`. */
export type SystemMethodDevice<R, A = void, E extends string = never> = DeviceType<{
  readonly '@': MethodType<R, A, E>;
}>;

export const processesDevice: DevicePlugin<SystemMethodDevice<readonly Process[]>['fields']> = ({
  device,
  method,
  Values,
}) => device('processes', { '@': method('none', Values.array(Process)) });

export const logDevice: DevicePlugin<
  SystemMethodDevice<LogPage, LogQuery, 'source-not-found' | 'cursor-invalid'>['fields']
> = ({ device, method }) =>
  device('log', {
    '@': method('none', LogPage, LogQuery, {
      errorKinds: ['source-not-found', 'cursor-invalid'],
      access: { call: 'manage' },
    }),
  });
