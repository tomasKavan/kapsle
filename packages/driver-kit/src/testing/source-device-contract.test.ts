import type { Value } from '@kapsle/client';
import {
  address,
  createKit,
  driverId,
  tail,
  type ChannelType,
  type DeviceType,
  type OptionalEndpointType,
  type ReadingType,
} from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry } from '@kapsle/module-sdk/testing';

import { createDriverKit } from '../create-driver-kit.js';
import { SourceUnreachable } from '../source-unreachable.js';
import { sourceDeviceContract, type SourceDeviceHarness } from './contract/index.js';
import { FixtureDriver } from './index.js';

const { device, reading, channel, optional, Values } = createKit('device');

/** A subscribeable channel, siblings of both shapes and one field left unbound. */
const pump: DeviceType<{
  readonly '@': ChannelType<{ on: boolean }>;
  readonly level: ReadingType<number>;
  readonly limit: ChannelType<number>;
  readonly extra: OptionalEndpointType<ChannelType<boolean>>;
}> = device('pump', {
  '@': channel(Values.struct({ on: Values.bool() }), { subscribe: true }),
  level: reading(Values.uint16(), { subscribe: true }),
  limit: channel(Values.uint16()),
  extra: optional(channel(Values.bool())),
});

type Fields = typeof pump.fields;

const START = { '@': { on: false }, level: 1, limit: 2 };
// `extra` is unbound, so its entries are never used; nor is what is written to a reading.
const CHANGED: Record<keyof Fields, Value> = {
  '@': { on: true },
  level: 11,
  limit: 12,
  extra: null,
};
const WRITTEN: Record<keyof Fields, Value> = {
  '@': { on: true },
  level: null,
  limit: 22,
  extra: null,
};

const SOURCE = driverId('src');
const AT = address(SOURCE, tail('p'));

sourceDeviceContract(pump, (): SourceDeviceHarness<Fields> => {
  const driver = new FixtureDriver(fakeContext(), { id: SOURCE });
  const source = driver.bind(tail('p'), pump, START);
  driver.attach();
  const consumer = fakeContext();
  consumer.messaging.peer(SOURCE, driver.peer);
  return {
    consumer,
    address: AT,
    unbound: ['extra'],
    change: (field) => {
      const value = CHANGED[field];
      source.set(field, value);
      return Promise.resolve(value);
    },
    writable: (field) => WRITTEN[field],
    unreachable: () => {
      source.unreachable();
      return Promise.resolve();
    },
  };
});

// The same device as a driver would write it, with `bindDevice` alone.
sourceDeviceContract(pump, (): SourceDeviceHarness<Fields> => {
  const plugins = new FakePluginRegistry().add('device', pump.kind, pump);
  const ctx = fakeContext({ plugins });
  const kit = createDriverKit(ctx);
  const memory = { on: false, level: 1, limit: 2 };
  let down = false;
  const reach = <T>(value: T): T => {
    if (down) throw new SourceUnreachable('the source is down');
    return value;
  };
  const bound = kit.bindDevice(tail('p'), pump, {
    '@': {
      onGet: () => reach({ on: memory.on }),
      onSet: (value: { on: boolean }) => {
        memory.on = reach(value.on);
        bound.fields['@']?.emit(value);
        return value;
      },
    },
    level: { onGet: () => reach(memory.level) },
    limit: {
      onGet: () => reach(memory.limit),
      onSet: (value: number) => (memory.limit = reach(value)),
    },
  });
  kit.attach();
  const consumer = fakeContext();
  consumer.messaging.peer(SOURCE, {
    onRequest: (req) => ctx.messaging.request(req),
    onEmit: ctx.messaging.onEmit,
    expand: ctx.messaging.expand,
  });
  return {
    consumer,
    address: AT,
    unbound: ['extra'],
    change: (field) => {
      if (field === '@') memory.on = true;
      if (field === 'level') memory.level = 11;
      if (field === 'limit') memory.limit = 12;
      return Promise.resolve(CHANGED[field]);
    },
    writable: (field) => WRITTEN[field],
    unreachable: () => {
      down = true;
      return Promise.resolve();
    },
  };
});
