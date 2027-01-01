import type { DevicePlugin, DeviceType, MethodType, ReadingType } from '@kapsle/module-sdk';

import {
  applyResultValue,
  changesetValue,
  dynamicFileValue,
  revisionListValue,
  validationValue,
} from './config-method-values.js';
import { configReadingValue } from './config-reading-value.js';
import { instancesValue } from './instances-value.js';
import {
  packageNameValue,
  packageReportValue,
  packageSourceValue,
  stagedChangesValue,
} from './package-method-values.js';
import type {
  DiscardError,
  InspectError,
  InstallError,
  RemoveError,
  RollbackPackagesError,
  SwitchError,
} from './package-methods.js';
import { packagesValue } from './packages-value.js';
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
export type ValidateMethod = MainMethod<unknown, unknown, 'static-config'>;
export type ApplyMethod = MainMethod<unknown, unknown, 'static-config' | 'conflict' | 'busy'>;
export type RevisionsMethod = MainMethod<unknown, void, 'static-config'>;
export type RevisionMethod = MainMethod<
  unknown,
  { readonly revision: number },
  'static-config' | 'unknown-revision'
>;
export type RollbackMethod = MainMethod<
  unknown,
  { readonly revision: number; readonly baseRevision: number },
  'static-config' | 'unknown-revision' | 'conflict' | 'busy'
>;
export type InspectPackageMethod = MainMethod<unknown, unknown, InspectError>;
export type InstallPackageMethod = MainMethod<unknown, unknown, InstallError>;
export type RemovePackageMethod = MainMethod<unknown, { readonly name: string }, RemoveError>;
/** `enablePackage` and `disablePackage`. */
export type SwitchPackageMethod = MainMethod<void, { readonly name: string }, SwitchError>;
export type DiscardStagedMethod = MainMethod<void, void, DiscardError>;
export type RollbackPackagesMethod = MainMethod<unknown, void, RollbackPackagesError>;

export const validateDevice: DevicePlugin<ValidateMethod['fields']> = ({ device, method }) =>
  device('main.validate', {
    '@': method('none', validationValue, changesetValue, {
      errorKinds: ['static-config'],
      access: { call: 'manage' },
    }),
  });

export const applyDevice: DevicePlugin<ApplyMethod['fields']> = ({ device, method }) =>
  device('main.apply', {
    '@': method('mutates', applyResultValue, changesetValue, {
      errorKinds: ['static-config', 'conflict', 'busy'],
      access: { call: 'administer', proof: true },
    }),
  });

export const revisionsDevice: DevicePlugin<RevisionsMethod['fields']> = ({ device, method }) =>
  device('main.revisions', {
    '@': method('none', revisionListValue, undefined, {
      errorKinds: ['static-config'],
      access: { call: 'manage' },
    }),
  });

export const revisionDevice: DevicePlugin<RevisionMethod['fields']> = ({
  device,
  method,
  Values,
}) =>
  device('main.revision', {
    '@': method('none', dynamicFileValue, Values.struct({ revision: Values.uint32() }), {
      errorKinds: ['static-config', 'unknown-revision'],
      access: { call: 'manage' },
    }),
  });

export const rollbackDevice: DevicePlugin<RollbackMethod['fields']> = ({
  device,
  method,
  Values,
}) =>
  device('main.rollback', {
    '@': method(
      'mutates',
      applyResultValue,
      Values.struct({ revision: Values.uint32(), baseRevision: Values.uint32() }),
      {
        errorKinds: ['static-config', 'unknown-revision', 'conflict', 'busy'],
        access: { call: 'administer', proof: true },
      },
    ),
  });

export const inspectPackageDevice: DevicePlugin<InspectPackageMethod['fields']> = ({
  device,
  method,
}) =>
  device('main.inspectPackage', {
    '@': method('none', packageReportValue, packageSourceValue, {
      errorKinds: ['bad-source', 'npm-failed', 'busy'],
      access: { call: 'administer' },
    }),
  });

export const installPackageDevice: DevicePlugin<InstallPackageMethod['fields']> = ({
  device,
  method,
}) =>
  device('main.installPackage', {
    '@': method('mutates', packageReportValue, packageSourceValue, {
      errorKinds: [
        'plugins-locked',
        'bad-source',
        'not-active',
        'in-use',
        'integrity-mismatch',
        'npm-failed',
        'busy',
      ],
      access: { call: 'administer', proof: true },
    }),
  });

export const removePackageDevice: DevicePlugin<RemovePackageMethod['fields']> = ({
  device,
  method,
}) =>
  device('main.removePackage', {
    '@': method('mutates', stagedChangesValue, packageNameValue, {
      errorKinds: [
        'plugins-locked',
        'unknown-package',
        'builtin',
        'system',
        'in-use',
        'npm-failed',
        'busy',
      ],
      access: { call: 'administer', proof: true },
    }),
  });

export const enablePackageDevice: DevicePlugin<SwitchPackageMethod['fields']> = ({
  device,
  method,
  Values,
}) =>
  device('main.enablePackage', {
    '@': method('mutates', Values.void, packageNameValue, {
      errorKinds: ['plugins-locked', 'unknown-package', 'builtin', 'in-use', 'busy'],
      access: { call: 'administer', proof: true },
    }),
  });

export const disablePackageDevice: DevicePlugin<SwitchPackageMethod['fields']> = ({
  device,
  method,
  Values,
}) =>
  device('main.disablePackage', {
    '@': method('mutates', Values.void, packageNameValue, {
      errorKinds: ['plugins-locked', 'unknown-package', 'builtin', 'in-use', 'busy'],
      access: { call: 'administer', proof: true },
    }),
  });

export const discardStagedDevice: DevicePlugin<DiscardStagedMethod['fields']> = ({
  device,
  method,
  Values,
}) =>
  device('main.discardStaged', {
    '@': method('mutates', Values.void, undefined, {
      errorKinds: ['plugins-locked', 'busy'],
      access: { call: 'administer', proof: true },
    }),
  });

export const rollbackPackagesDevice: DevicePlugin<RollbackPackagesMethod['fields']> = ({
  device,
  method,
}) =>
  device('main.rollbackPackages', {
    '@': method('mutates', stagedChangesValue, undefined, {
      errorKinds: ['plugins-locked', 'no-previous', 'in-use', 'busy'],
      access: { call: 'administer', proof: true },
    }),
  });

export const configDevice: DevicePlugin<MainReading<unknown>['fields']> = ({ device, reading }) =>
  device('main.config', { '@': reading(configReadingValue, { subscribe: true }) });

export const instancesDevice: DevicePlugin<MainReading<unknown>['fields']> = ({
  device,
  reading,
}) => device('main.instances', { '@': reading(instancesValue, { subscribe: true }) });

export const packagesDevice: DevicePlugin<MainReading<unknown>['fields']> = ({ device, reading }) =>
  device('main.packages', { '@': reading(packagesValue, { subscribe: true }) });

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
