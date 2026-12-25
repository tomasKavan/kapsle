import { setImmediate } from 'node:timers/promises';

import type { Value } from '@kapsle/client';
import { address as toAddress, extendTail, parseAddress } from '@kapsle/module-sdk';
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

    it('[09 §8.1] an unreachable device answers `unreachable` to GET, SET and CALL', async () => {
      const harness = await make();
      const { messaging } = harness.consumer;
      const keys = gettable(type, harness);
      // Taken while the source still answers.
      const writes = keys
        .filter((key) => endpointOf(type, key)?.shape === 'channel')
        .map((key) => [key, harness.writable(key)] as const);
      const calls = boundKeys(type, harness)
        .filter((key) => endpointOf(type, key)?.shape === 'method')
        .map((key) => [key, harness.args(key)] as const);
      await harness.unreachable();

      for (const key of keys) {
        const response = await messaging.get(fieldAddress(harness.address, key));
        expect(answerOf(response), key).toEqual({ error: 'unreachable' });
      }
      for (const [key, value] of writes) {
        const response = await messaging.set(fieldAddress(harness.address, key), value);
        expect(answerOf(response), key).toEqual({ error: 'unreachable' });
      }
      for (const [key, args] of calls) {
        const response = await messaging.call(fieldAddress(harness.address, key), args);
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
