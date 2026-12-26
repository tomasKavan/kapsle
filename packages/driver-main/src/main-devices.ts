import type { DevicePlugin, DeviceType, MethodType, ReadingType } from '@kapsle/module-sdk';

import { configReadingValue } from './config-reading-value.js';
import { instancesValue } from './instances-value.js';
import { pluginDescriptionValue } from './plugin-description-value.js';

// The `device` plugins of 03 §2.3 and §2.4: the manifest names each by its export.

/** A device that is one `reading`. */
export type MainReading<T> = DeviceType<{ readonly '@': ReadingType<T> }>;

/** A device that is one `method`. */
export type MainMethod<R, A = void, E extends string = never> = DeviceType<{
  readonly '@': MethodType<R, A, E>;
}>;

export type DescribeMethod = MainMethod<
  unknown,
  { readonly kind: string; readonly id: string },
  'unknown-plugin' | 'load-failed'
>;
export type RestartMethod = MainMethod<void, { readonly key: string }, 'unknown-instance'>;
export type ReloadMethod = MainMethod<void, void, 'busy'>;
export type RestartDaemonMethod = MainMethod<void>;

export const configDevice: DevicePlugin<MainReading<unknown>['fields']> = ({ device, reading }) =>
  device('main.config', { '@': reading(configReadingValue, { subscribe: true }) });

export const instancesDevice: DevicePlugin<MainReading<unknown>['fields']> = ({
  device,
  reading,
}) => device('main.instances', { '@': reading(instancesValue, { subscribe: true }) });

export const describeDevice: DevicePlugin<DescribeMethod['fields']> = ({
  device,
  method,
  Values,
}) =>
  device('main.describe', {
    '@': method(
      'none',
      pluginDescriptionValue,
      Values.struct({ kind: Values.string(), id: Values.string() }),
      { errorKinds: ['unknown-plugin', 'load-failed'], access: { call: 'manage' } },
    ),
  });

export const restartDevice: DevicePlugin<RestartMethod['fields']> = ({ device, method, Values }) =>
  device('main.restart', {
    '@': method('mutates', Values.void, Values.struct({ key: Values.string() }), {
      errorKinds: ['unknown-instance'],
      access: { call: 'administer' },
    }),
  });

export const reloadDevice: DevicePlugin<ReloadMethod['fields']> = ({ device, method, Values }) =>
  device('main.reload', {
    '@': method('mutates', Values.void, undefined, {
      errorKinds: ['busy'],
      access: { call: 'administer' },
    }),
  });

export const restartDaemonDevice: DevicePlugin<RestartDaemonMethod['fields']> = ({
  device,
  method,
  Values,
}) =>
  device('main.restartDaemon', {
    // 34-04-05 §6.1, §8: with proof.
    '@': method('mutates', Values.void, undefined, {
      access: { call: 'administer', proof: true },
    }),
  });
