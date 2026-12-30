import {
  address,
  covers,
  createKit,
  deadlineFrom,
  driverId,
  extendTail,
  followIntrospection,
  getMany,
  isDeviceRef,
  isDriverKitChange,
  isDriverKitIntrospection,
  isFieldEntry,
  matchesDeviceType,
  millis,
  parseAddress,
  remaining,
  reservedTails,
  scheduleRepeating,
  signalFor,
  tail,
  watchDevice,
} from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import {
  DomainRefusal,
  driverKit,
  getReturnFields,
  RejectedPayload,
  SourceTimeout,
  SourceUnreachable,
  type DriverKitLib,
} from './index.js';
import { boot, ro } from './testing/bind-fixtures.js';
import { send } from './testing/dispatch-fixtures.js';
import { refusingPlugin, type Switch } from './testing/refusing-plugin-fixtures.js';

/** Every member of `DriverKitLib` in 09 §2 but `create`, as a built-in imports it. */
const imports: Omit<DriverKitLib, 'create'> = {
  RejectedPayload,
  SourceUnreachable,
  SourceTimeout,
  DomainRefusal,
  getReturnFields,
  isDriverKitIntrospection,
  isDriverKitChange,
  isDeviceRef,
  isFieldEntry,
  matchesDeviceType,
  followIntrospection,
  watchDevice,
  driverId,
  tail,
  extendTail,
  address,
  parseAddress,
  covers,
  reservedTails,
  millis,
  deadlineFrom,
  remaining,
  signalFor,
  scheduleRepeating,
  getMany,
};

describe('the driverKit namespace', () => {
  it('[09 §2] holds exactly the members of DriverKitLib', () => {
    const members = new Map<string, unknown>(Object.entries(driverKit));

    expect([...members.keys()].sort()).toEqual(['create', ...Object.keys(imports)].sort());
    for (const member of members.values()) expect(member).toBeDefined();
  });

  it.each(Object.entries(imports))(
    '[09 §2] %s is the same object as the built-in import',
    (name, imported) => {
      const members = new Map<string, unknown>(Object.entries(driverKit));

      expect(members.get(name)).toBe(imported);
    },
  );

  it('[09 §2] create(ctx) gives a working DriverKit on that ctx', async () => {
    const { ctx } = boot();
    const kit = driverKit.create(ctx);
    kit.bindDevice(tail('x'), ro, { '@': { onGet: () => true } });
    kit.attach();

    expect(await send(ctx, 'GET', 'x')).toMatchObject({ ok: true, body: true });
  });

  it('[09 §2] each create(ctx) has a device table of its own', () => {
    const first = driverKit.create(boot().ctx);
    const second = driverKit.create(boot().ctx);
    first.bindDevice(tail('x'), ro, { '@': {} });

    expect(first.list()).toHaveLength(1);
    expect(second.list()).toEqual([]);
  });
});

/** The plugin of `refusing-plugin-fixtures.ts`, built with `createKit` and started on a fake context. */
async function startPlugin() {
  const { channel, device, Values } = createKit('device');
  const type: Switch = device('switch', {
    '@': { ...channel(Values.bool()), errorKinds: ['locked'] as const },
  });
  const plugins = new FakePluginRegistry();
  plugins.add('device', type.kind, type);
  const ctx = fakeContext({ plugins });
  const kit = createKit<{ readonly driverKit: DriverKitLib }>('driver', {
    hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
    plugins,
  });
  const descriptor = await refusingPlugin(kit);
  await descriptor.createInstance(ctx).start();
  return ctx;
}

describe('a plugin that imports no @kapsle/* at runtime', () => {
  it.each([
    ['RejectedPayload', 'rejects', { kind: 'bad-payload', detail: 'wrong mode' }],
    ['SourceUnreachable', 'down', { kind: 'unreachable', detail: 'bus down' }],
    ['SourceTimeout', 'stalls', { kind: 'timeout', detail: 'no reply' }],
    ['DomainRefusal', 'refuses', { kind: 'domain-error', domainErrorKind: 'locked' }],
  ])('[09 §8] %s from its kit is answered as for a built-in', async (_, at, error) => {
    const ctx = await startPlugin();

    const res = await send(ctx, 'SET', at, { payload: true });

    expect(res).toMatchObject({ ok: false, error });
  });
});
