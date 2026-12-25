import { setImmediate } from 'node:timers/promises';

import type { Value } from '@kapsle/client';
import { address as toAddress, extendTail, parseAddress, reservedTails } from '@kapsle/module-sdk';
import type { Address, DeviceType, InstanceContext, Response } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import type { DeviceFields } from '../../device-fields.js';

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
  /** The wire value of the args of a `CALL` of the method `field`. */
  args(field: keyof F): Value;
  /** The source stops answering. */
  unreachable(): Promise<void>;
}

/** The address of one field: `'@'` is the device's own (09 §3.4). */
function fieldAddress(device: Address, key: string): Address {
  if (key === '@') return device;
  const { driverId, tail } = parseAddress(device);
  return toAddress(driverId, extendTail(tail, key));
}

/** The type of a field, `optional()` or not. */
function endpointOf<F extends DeviceFields>(type: DeviceType<F>, key: string) {
  const field = type.fields[key];
  return field !== undefined && 'optional' in field ? field.type : field;
}

/** The fields of `type` the device binds. */
function boundKeys<F extends DeviceFields>(
  type: DeviceType<F>,
  harness: SourceDeviceHarness<F>,
): (keyof F & string)[] {
  return Object.keys(type.fields).filter(
    (key): key is keyof F & string => !harness.unbound.includes(key),
  );
}

/** The bound fields of `type` that answer `GET`. */
function gettable<F extends DeviceFields>(
  type: DeviceType<F>,
  harness: SourceDeviceHarness<F>,
): (keyof F & string)[] {
  return boundKeys(type, harness).filter((key) => endpointOf(type, key)?.shape !== 'method');
}

/** What a `GET`, `SET` or `CALL` answered: its body, or its error kind. */
function answerOf(response: Response): { body: Value } | { error: string } {
  return response.ok ? { body: response.body } : { error: response.error.kind };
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
    it('[09 §8.1] GET answers the current value', async () => {
      const harness = await make();
      const { messaging } = harness.consumer;
      // A device of methods alone has nothing to GET, but it binds something.
      expect(boundKeys(type, harness)).not.toEqual([]);

      for (const key of gettable(type, harness)) {
        const now = await harness.change(key);
        const response = await messaging.get(fieldAddress(harness.address, key));
        expect(answerOf(response), key).toEqual({ body: now });
      }
    });

    it('[09 §8.1] SET answers the written value and emits it', async () => {
      const harness = await make();
      const { messaging } = harness.consumer;
      const channels = gettable(type, harness).filter(
        (key) => endpointOf(type, key)?.shape === 'channel',
      );

      for (const key of channels) {
        const at = fieldAddress(harness.address, key);
        const endpoint = endpointOf(type, key);
        const subscribe = endpoint?.shape === 'channel' && endpoint.subscribe;
        const seen: Value[] = [];
        if (subscribe) {
          messaging.subscribe(at, (event) => {
            // A device tail also covers its sibling fields (05 §7).
            if (event.address === at) seen.push(event.value);
          });
          await setImmediate();
        }
        const next = harness.writable(key);

        expect(answerOf(await messaging.set(at, next)), key).toEqual({ body: next });

        if (subscribe) {
          await setImmediate();
          expect(seen.at(-1), key).toEqual(next);
          messaging.unsubscribe(at);
        }
        expect(answerOf(await messaging.get(at)), key).toEqual({ body: next });
      }
    });

    it('[09 §8.1] an unreachable device is listed in $unreachable', async () => {
      const harness = await make();
      const { messaging } = harness.consumer;
      const { driverId, tail } = parseAddress(harness.address);
      const list = toAddress(driverId, reservedTails.unreachable);
      // Not listed before, so the listing below comes from `unreachable()`.
      expect(answerOf(await messaging.get(list))).toEqual({ body: [] });

      await harness.unreachable();

      expect(answerOf(await messaging.get(list))).toEqual({ body: [tail] });
    });

    it('[09 §8.1] GET of a channel of an unreachable device answers `unreachable`', async () => {
      const harness = await make();
      const { messaging } = harness.consumer;
      const channels = gettable(type, harness).filter(
        (key) => endpointOf(type, key)?.shape === 'channel',
      );

      await harness.unreachable();

      for (const key of channels) {
        const response = await messaging.get(fieldAddress(harness.address, key));
        expect(answerOf(response), key).toEqual({ error: 'unreachable' });
      }
    });

    it('[09 §8.1] an `optional()` field left unbound is absent', async () => {
      const harness = await make();
      const { messaging } = harness.consumer;

      for (const key of harness.unbound.map(String)) {
        const field = type.fields[key];
        expect(field !== undefined && 'optional' in field, key).toBe(true);
        const response = await messaging.get(fieldAddress(harness.address, key));
        expect(answerOf(response), key).toEqual({ error: 'unknown-address' });
      }
    });
  });
}
