import type { Value } from '@kapsle/client';
import type { Address, DeviceType, InstanceContext } from '@kapsle/module-sdk';
import { describe, it } from 'vitest';

import type { DeviceFields } from '../../device-fields.js';
import { notImplemented } from '../not-implemented.js';

/** One source device, a consumer linked to it and the way to change its world. */
export interface SourceDeviceHarness<F extends DeviceFields> {
  /** A consumer whose messaging is linked to the driver of the device. */
  readonly consumer: InstanceContext;
  /** The device, as `consumer` reaches it. */
  readonly address: Address;
  /** The `optional()` fields the device leaves unbound. */
  readonly unbound: readonly (keyof F)[];
  /** Changes the source behind `field`; resolves with what a `GET` answers from now on. */
  change(field: keyof F): Promise<Value>;
  /** A wire value a `SET` of the channel `field` may write, other than the current one. */
  writable(field: keyof F): Value;
  /** The source stops answering. */
  unreachable(): Promise<void>;
}

/**
 * What a device that other drivers consume promises (09 §8.1).
 *
 * @param make a new harness for each case
 */
export function sourceDeviceContract<F extends DeviceFields>(
  type: DeviceType<F>,
  make: () => SourceDeviceHarness<F> | Promise<SourceDeviceHarness<F>>,
): void {
  describe(`[09 §8.1] sourceDeviceContract ${type.kind}`, () => {
    it.each([
      'GET answers the current value',
      'SET answers the written value and emits it',
      'an unreachable device answers `unreachable` to GET and SET',
      'an `optional()` field left unbound is absent',
    ])('[09 §8.1] %s', () => {
      notImplemented(make);
    });
  });
}
