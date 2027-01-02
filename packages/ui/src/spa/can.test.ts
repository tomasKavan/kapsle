import type { Value } from '@kapsle/client';
import { FakeKapsleClient } from '@kapsle/client/testing';
import { describe, expect, it } from 'vitest';
import { computed } from 'vue';

import { flush } from '../testing/spa-fixtures.js';
import { createAccess, type Access } from './can.js';

type Op = Parameters<Access['can']>[1];

const BOOL = { type: 'primitive', format: 'bool' };
const channel = (access?: Value): Value => ({
  shape: 'channel',
  subscribe: true,
  schema: BOOL,
  ...(access === undefined ? {} : { access }),
});
const KINDS: Value = {
  RO: {
    fields: {
      '@': channel(),
      directSwitch: channel(),
      mode: channel({ write: 'administer' }),
      reset: {
        shape: 'method',
        subscribe: false,
        effect: 'mutates',
        schema: { type: 'void' },
        access: { call: 'manage', proof: true },
      },
    },
  },
};
const RO_1: Value = { tail: '1.ro.01', kind: 'RO', unbound: ['directSwitch'] };
const RO_2: Value = { tail: '1.ro.02', kind: 'RO' };

const full = (driver: string, devices: readonly Value[], typeName = 'modbus-io'): Value => ({
  driverId: driver,
  driverTypeName: typeName,
  type: 'driver-kit',
  form: 'full',
  generation: { epoch: 'e1', n: 1 },
  kinds: KINDS,
  devices,
});
const change = (driver: string, from: number, devices: Readonly<Record<string, Value>>): Value => ({
  driverId: driver,
  type: 'driver-kit',
  form: 'change',
  from: { epoch: 'e1', n: from },
  to: { epoch: 'e1', n: from + 1 },
  devices,
});
const links = (...drivers: readonly string[]): Value =>
  drivers.map((driver) => ({ driver, up: true }));

/** A session with the driver `ext1`, whose introspection has come. */
async function linked(): Promise<{ client: FakeKapsleClient; access: Access }> {
  const client = new FakeKapsleClient();
  client.answer('$links', 'get', links('ext1'));
  client.answer('ext1:$introspect', 'get', full('ext1', [RO_1]));
  const access = createAccess(client);
  await flush();
  return { client, access };
}

const introspected = (client: FakeKapsleClient): readonly string[] =>
  client.subscriptions.filter((address) => address.endsWith(':$introspect')).toSorted();

describe('createAccess', () => {
  it('[34 §3] it subscribes `$links`, then `$introspect` of each linked driver, also of a new one', async () => {
    const client = new FakeKapsleClient();
    createAccess(client);
    await flush();
    expect(client.subscriptions).toEqual(['$links']);

    client.push('$links', links('ext1', 'dali1'));
    await flush();
    expect(introspected(client)).toEqual(['dali1:$introspect', 'ext1:$introspect']);

    client.push('$links', links('ext1', 'dali1', 'home'));
    await flush();
    expect(introspected(client)).toEqual([
      'dali1:$introspect',
      'ext1:$introspect',
      'home:$introspect',
    ]);
    // one subscription each: a list that comes again adds none
    const subscribed = client.requests.filter(
      ({ op, address }) => op === 'subscribe' && address === 'ext1:$introspect',
    );
    expect(subscribed).toHaveLength(1);
  });

  it.each<[string, Op]>([
    ['ext1:1.ro.01', 'read'],
    ['ext1:1.ro.01', 'write'],
    // without a `privilege` no mark is enforced
    ['ext1:1.ro.01.mode', 'write'],
    ['ext1:1.ro.01.reset', 'call'],
  ])('[34-02-03 §12] the introspection lists %s → %s is true', async (address, op) => {
    const { access } = await linked();

    expect(access.can(address, op)).toBe(true);
  });

  it.each<[string, string, Op]>([
    ['a device it does not list', 'ext1:1.ro.02', 'read'],
    ['a field its kind does not have', 'ext1:1.ro.01.nothing', 'read'],
    ['a field in `unbound`', 'ext1:1.ro.01.directSwitch', 'write'],
    ['a tail that only starts as a listed one', 'ext1:1.ro.010', 'read'],
  ])('[34-02-03 §12] %s → false', async (_name, address, op) => {
    const { access } = await linked();

    expect(access.can(address, op)).toBe(false);
  });

  it('[34-02-03 §12] before the introspection comes it is false, then a view sees true', async () => {
    const client = new FakeKapsleClient();
    client.answer('$links', 'get', links('ext1'));
    const access = createAccess(client);
    await flush();
    const shown = computed(() => access.can('ext1:1.ro.01', 'write'));
    expect(shown.value).toBe(false);

    client.push('ext1:$introspect', full('ext1', [RO_1]));
    await flush();

    expect(shown.value).toBe(true);
  });

  it.each([
    ['a driver that is not in `$links`', 'kv:settings'],
    ['an address of the api', '$ext.inspector.shared.apps'],
    ['the links', '$links'],
    ['a reserved tail', 'ext1:$health'],
  ])('[34-02-03 §12] %s → true: the UI cannot know', async (_name, address) => {
    const { access } = await linked();

    for (const op of ['read', 'write', 'call'] as const) {
      expect(access.can(address, op)).toBe(true);
    }
  });

  it('[09 §6] a change of the introspection changes the answer, in an open view too', async () => {
    const { client, access } = await linked();
    const first = computed(() => access.can('ext1:1.ro.01', 'write'));
    const second = computed(() => access.can('ext1:1.ro.02', 'write'));
    expect([first.value, second.value]).toEqual([true, false]);

    client.push('ext1:$introspect', change('ext1', 1, { '1.ro.02': RO_2 }));
    await flush();
    expect([first.value, second.value]).toEqual([true, true]);

    client.push('ext1:$introspect', change('ext1', 2, { '1.ro.01': null }));
    await flush();
    expect([first.value, second.value]).toEqual([false, true]);
  });

  it('[34-04-01 §2] `driversOf` has the relayed drivers of a type, and a view follows it', async () => {
    const { client, access } = await linked();
    const system = computed(() => access.driversOf('system'));
    expect(system.value).toEqual([]);
    expect(access.driversOf('modbus-io')).toEqual(['ext1']);

    client.push('plc:$introspect', full('plc', [], 'system'));
    client.push('sys:$introspect', full('sys', [], 'system'));
    client.push('$links', links('sys', 'ext1', 'plc'));
    await flush();
    expect(system.value).toEqual(['sys', 'plc']);

    // a change does not say the type again
    client.push('sys:$introspect', change('sys', 1, { '1.ro.01': RO_1 }));
    client.push('$links', links('sys', 'ext1'));
    await flush();
    expect(system.value).toEqual(['sys']);
  });

  it('[34 §3] `stop` ends its subscriptions', async () => {
    const { client, access } = await linked();
    expect(client.subscriptions).not.toEqual([]);

    access.stop();

    expect(client.subscriptions).toEqual([]);
  });
});
