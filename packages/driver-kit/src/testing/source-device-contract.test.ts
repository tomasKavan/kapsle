import type { Value } from '@kapsle/client';
import {
  address,
  createKit,
  driverId,
  tail,
  type ChannelType,
  type DeviceType,
  type MethodType,
  type OptionalEndpointType,
  type ReadingType,
} from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry, type FakeContext } from '@kapsle/module-sdk/testing';

import { createDriverKit } from '../create-driver-kit.js';
import type { DeviceFields } from '../device-fields.js';
import { SourceUnreachable } from '../source-unreachable.js';
import { sourceDeviceContract, type SourceDeviceHarness } from './contract/index.js';
import { FixtureDriver, fixtureTypes } from './index.js';

const { device, reading, channel, method, optional, Values } = createKit('device');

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

/** A consumer of the driver that runs on `ctx`, bound by hand. */
function linkedTo(ctx: FakeContext): FakeContext {
  const consumer = fakeContext();
  consumer.messaging.peer(SOURCE, {
    onRequest: (req) => ctx.messaging.request(req),
    onEmit: ctx.messaging.onEmit,
    expand: ctx.messaging.expand,
  });
  return consumer;
}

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
    args: () => null,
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
  return {
    consumer: linkedTo(ctx),
    address: AT,
    unbound: ['extra'],
    change: (field) => {
      if (field === '@') memory.on = true;
      if (field === 'level') memory.level = 11;
      if (field === 'limit') memory.limit = 12;
      return Promise.resolve(CHANGED[field]);
    },
    writable: (field) => WRITTEN[field],
    args: () => null,
    unreachable: () => {
      down = true;
      kit.setReachable([tail('p')], false);
      return Promise.resolve();
    },
  };
});

// Devices of methods alone, as `MODBUS_RAW` is (11 §6): nothing to GET or SET.

/** The harness of a device of methods: `change` and `writable` have no field to serve. */
function methodHarness<F extends DeviceFields>(
  consumer: FakeContext,
  unbound: readonly (keyof F)[],
  args: Value,
  unreachable: () => void,
): SourceDeviceHarness<F> {
  const noValue = (field: keyof F): never => {
    throw new Error(`field ${String(field)}: a method has no value`);
  };
  return {
    consumer,
    address: AT,
    unbound,
    change: noValue,
    writable: noValue,
    args: () => args,
    unreachable: () => {
      unreachable();
      return Promise.resolve();
    },
  };
}

/** A `FixtureDevice` of a type of methods; an `optional()` one stays unbound. */
function fixtureOfMethods<F extends DeviceFields>(
  type: DeviceType<F>,
  unbound: readonly (keyof F)[],
  args: Value,
): SourceDeviceHarness<F> {
  const driver = new FixtureDriver(fakeContext(), { id: SOURCE });
  const source = driver.bind(tail('p'), type);
  driver.attach();
  const consumer = fakeContext();
  consumer.messaging.peer(SOURCE, driver.peer);
  return methodHarness(consumer, unbound, args, () => {
    source.unreachable();
  });
}

/** The `onCall` of a method of a source that may be down. */
function answering<R>(isDown: () => boolean, result: R) {
  return () =>
    Promise.resolve(
      isDown()
        ? ({ ok: false, kind: 'unreachable', detail: 'the source is down' } as const)
        : ({ ok: true, result } as const),
    );
}

sourceDeviceContract(fixtureTypes.cmd, () => fixtureOfMethods(fixtureTypes.cmd, [], 'go'));

sourceDeviceContract(fixtureTypes.cmd, () => {
  const { cmd } = fixtureTypes;
  const ctx = fakeContext({ plugins: new FakePluginRegistry().add('device', cmd.kind, cmd) });
  const kit = createDriverKit(ctx);
  let down = false;
  kit.bindDevice(tail('p'), cmd, { '@': { onCall: answering(() => down, 'done') } });
  kit.attach();
  return methodHarness<typeof cmd.fields>(linkedTo(ctx), [], 'go', () => {
    down = true;
    kit.setReachable([tail('p')], false);
  });
});

/** Several methods and no `'@'`, one of them left unbound. */
const port: DeviceType<{
  readonly read: MethodType<number, number>;
  readonly write: MethodType<boolean, number>;
  readonly flash: OptionalEndpointType<MethodType<boolean>>;
}> = device('port', {
  read: method('none', Values.uint16(), Values.uint16()),
  write: method('mutates', Values.bool(), Values.uint16()),
  flash: optional(method('mutates', Values.bool())),
});

sourceDeviceContract(port, () => fixtureOfMethods(port, ['flash'], 7));

sourceDeviceContract(port, () => {
  const ctx = fakeContext({ plugins: new FakePluginRegistry().add('device', port.kind, port) });
  const kit = createDriverKit(ctx);
  let down = false;
  const isDown = () => down;
  kit.bindDevice(tail('p'), port, {
    read: { onCall: answering(isDown, 1) },
    write: { onCall: answering(isDown, true) },
  });
  kit.attach();
  return methodHarness<typeof port.fields>(linkedTo(ctx), ['flash'], 7, () => {
    down = true;
    kit.setReachable([tail('p')], false);
  });
});
