import {
  address,
  createKit,
  driverId,
  groupId,
  isDriverKitIntrospection,
  reservedTails,
  tail,
  type GroupEntry,
} from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { createDriverKit } from './create-driver-kit.js';
import { boot, di, ro, unused } from './testing/bind-fixtures.js';
import { changeSince, full, introspect } from './testing/introspect-fixtures.js';

const { device, reading, channel, method, Values } = createKit('device');

/** Every member a `FieldEntry` can have, with no access mark. */
const plain = device('plain', {
  '@': reading(Values.struct({ value: Values.uint16({ unit: 'ms' }) }), { subscribe: true }),
  split: channel(Values.uint16(), { set: Values.bool() }),
  quiet: channel(Values.bool()),
  run: method('mutates', Values.uint32(), Values.string()),
  peek: method('none', Values.bool()),
});

/** The marks of 09 §3.2. */
const marked = device('marked', {
  '@': reading(Values.struct({ on: Values.bool() }), { access: { read: 'manage' } }),
  mode: channel(Values.bool(), { access: { write: 'manage', proof: true } }),
  secret: channel(Values.bool(), { access: { read: 'administer', inClients: 'forbidden' } }),
  user: method('mutates', Values.void, undefined, { access: { call: 'administer' } }),
  check: method('none', Values.void, undefined, { access: { inClients: 'allowed' } }),
});

const reads = { onGet: unused };
const writes = { onGet: unused, onSet: unused };
const calls = { onCall: unused };

function bootWith(...types: readonly (typeof plain | typeof marked)[]) {
  const booted = boot();
  for (const type of types) booted.plugins.add('device', type.kind, type);
  return booted;
}

const bindRo = (kit: ReturnType<typeof boot>['kit'], at: string, label?: string) =>
  kit.bindDevice(tail(at), ro, { '@': writes }, label === undefined ? {} : { label });

const top: GroupEntry = { label: { en: 'Unit 2' }, order: 1 };
const child: GroupEntry = { label: { en: 'Relays', cs: 'Relé' }, parent: groupId('2') };

describe('$introspect payload', () => {
  it('[09 §8] a full answer names the driver from its context and passes the guard', async () => {
    const plugins = new FakePluginRegistry();
    plugins.add('device', ro.kind, ro);
    const ctx = fakeContext({ plugins, id: driverId('ext1'), type: 'modbus-io' });
    const kit = createDriverKit(ctx);
    bindRo(kit, 'a');
    kit.attach();

    const res = await ctx.messaging.request({
      address: address(driverId('ext1'), reservedTails.introspect),
      method: 'GET',
    });

    if (!res.ok) throw new Error(res.error.kind);
    expect(isDriverKitIntrospection(res.body)).toBe(true);
    expect(res.body).toMatchObject({
      driverId: 'ext1',
      driverTypeName: 'modbus-io',
      type: 'driver-kit',
      form: 'full',
    });
    expect(Object.keys(res.body ?? {}).sort()).toEqual(
      ['devices', 'driverId', 'driverTypeName', 'form', 'generation', 'kinds', 'type'].sort(),
    );
  });

  it('[09 §8] each kind appears once, however many devices use it', async () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'a');
    bindRo(kit, 'b');
    bindRo(kit, 'c');
    kit.attach();

    const answer = await full(ctx);

    expect(Object.keys(answer.kinds)).toEqual(['ro']);
    expect(answer.devices.map((ref) => ref.tail).sort()).toEqual(['a', 'b', 'c']);
  });

  it('[09 §4] a kind with no bound device is not in a full answer', async () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'a');
    kit.bindDevice(tail('d'), di, { '@': reads, debounce: writes });
    kit.unbindDevice(tail('d'));
    kit.attach();

    const answer = await full(ctx);

    expect(Object.keys(answer.kinds)).toEqual(['ro']);
    expect(answer.devices.map((ref) => ref.tail)).toEqual(['a']);
  });

  it('[09 §8] a KindEntry lists every declared field, optional() ones included', async () => {
    const { ctx, kit } = boot();
    kit.bindDevice(tail('d'), di, { '@': reads, debounce: writes });
    kit.attach();

    const answer = await full(ctx);

    expect(Object.keys(answer.kinds['di']?.fields ?? {}).sort()).toEqual(
      ['@', 'debounce', 'directSwitch'].sort(),
    );
  });

  it('[09 §8] a FieldEntry holds the declarative data of its type and no codec', async () => {
    const { ctx, kit } = bootWith(plain);
    kit.bindDevice(tail('p'), plain, {
      '@': reads,
      split: writes,
      quiet: writes,
      run: calls,
      peek: calls,
    });
    kit.attach();

    const body = await introspect(ctx);

    // What is on the wire is all there is: a codec or a function would not survive this.
    const wire: unknown = JSON.parse(JSON.stringify(body));
    expect(body).toEqual(wire);
    const { fields } = plain;
    expect(wire).toHaveProperty(['kinds', 'plain', 'fields'], {
      '@': { shape: 'reading', subscribe: true, schema: fields['@'].schema },
      split: {
        shape: 'channel',
        subscribe: false,
        schema: fields.split.schema,
        setSchema: fields.split.setSchema,
      },
      quiet: { shape: 'channel', subscribe: false, schema: fields.quiet.schema },
      run: {
        shape: 'method',
        subscribe: false,
        effect: 'mutates',
        schema: fields.run.resultSchema,
        argsSchema: fields.run.argsSchema,
      },
      peek: {
        shape: 'method',
        subscribe: false,
        effect: 'none',
        schema: fields.peek.resultSchema,
      },
    });
  });

  it('[09 §8] an optional() field left unbound is in `unbound`', async () => {
    const { ctx, kit } = boot();
    kit.bindDevice(tail('without'), di, { '@': reads, debounce: writes });
    kit.bindDevice(tail('with'), di, { '@': reads, debounce: writes, directSwitch: writes });
    kit.attach();

    const { devices } = await full(ctx);

    expect(devices.find((ref) => ref.tail === 'without')?.unbound).toEqual(['directSwitch']);
    expect(devices.find((ref) => ref.tail === 'with')?.unbound ?? []).toEqual([]);
  });
});

describe('$introspect devices and access', () => {
  it("[09 §8] a single-'@' device is an ordinary DeviceRef", async () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'a');
    kit.attach();

    const { devices } = await full(ctx);

    expect(devices).toStrictEqual([{ tail: 'a', kind: 'ro' }]);
  });

  it('[09 §8] a field with no marks has no `access`; marks are carried as declared', async () => {
    const { ctx, kit } = bootWith(marked);
    bindRo(kit, 'a');
    kit.bindDevice(tail('m'), marked, {
      '@': reads,
      mode: writes,
      secret: writes,
      user: calls,
      check: calls,
    });
    kit.attach();

    const { kinds } = await full(ctx);

    expect(kinds['ro']?.fields['@']).not.toHaveProperty('access');
    const fields = kinds['marked']?.fields;
    expect(fields?.['@']?.access).toStrictEqual({ read: 'manage' });
    expect(fields?.['mode']?.access).toStrictEqual({ write: 'manage', proof: true });
    expect(fields?.['secret']?.access).toStrictEqual({
      read: 'administer',
      inClients: 'forbidden',
    });
    expect(fields?.['user']?.access).toStrictEqual({ call: 'administer' });
    expect(fields?.['check']?.access).toStrictEqual({ inClients: 'allowed' });
  });

  it('[09 §8] a label is on the DeviceRef in full and change; without one, no key', async () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'a', 'RO1.1');
    bindRo(kit, 'b');
    kit.attach();
    const before = await full(ctx);

    expect(before.devices.find((ref) => ref.tail === 'a')?.label).toBe('RO1.1');
    expect(before.devices.find((ref) => ref.tail === 'b')).not.toHaveProperty('label');

    bindRo(kit, 'c', 'RO1.2');
    bindRo(kit, 'd');
    const { devices } = await changeSince(ctx, before.generation);

    expect(devices[tail('c')]?.label).toBe('RO1.2');
    expect(devices[tail('d')]).not.toBeNull();
    expect(devices[tail('d')]).not.toHaveProperty('label');
  });

  it("[09 §8] groups and a device's group are in full and in the next change", async () => {
    const { ctx, kit } = boot();
    kit.defineGroup(groupId('2'), top);
    kit.defineGroup(groupId('2/ro'), child);
    kit.bindDevice(tail('a'), ro, { '@': writes }, { group: groupId('2/ro') });
    bindRo(kit, 'b');
    kit.attach();
    const before = await full(ctx);

    expect(before.groups).toEqual({ '2': top, '2/ro': child });
    expect(before.devices.find((ref) => ref.tail === 'a')?.group).toBe('2/ro');
    expect(before.devices.find((ref) => ref.tail === 'b')).not.toHaveProperty('group');

    const ai: GroupEntry = { label: { en: 'Analog' } };
    kit.defineGroup(groupId('ai'), ai);
    kit.bindDevice(tail('c'), ro, { '@': writes }, { group: groupId('ai') });
    const change = await changeSince(ctx, before.generation);

    expect(change.groups).toEqual({ ai });
    expect(change.devices[tail('c')]?.group).toBe('ai');
  });

  it('[09 §8] a driver that defines no group has no `groups` key', async () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'a');
    kit.attach();

    expect(await full(ctx)).not.toHaveProperty('groups');
  });
});
