import { createKit, groupId, tail, type BindOptions } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import type { DriverKit } from './driver-kit.js';
import { boot, bus, cmd, di, fatalsOf, ro, unused } from './testing/bind-fixtures.js';

const { device, channel, optional, Values } = createKit('device');

const bindRo = (kit: DriverKit, at: string, opts?: BindOptions) =>
  kit.bindDevice(tail(at), ro, { '@': {} }, opts);
const bindDi = (kit: DriverKit, at: string) =>
  kit.bindDevice(tail(at), di, { '@': {}, debounce: {} });

/** A second object under the kind of `ro`. */
const otherRo = device('ro', { '@': channel(Values.bool()) });

describe('bindDevice', () => {
  it('[09 §8] a kind that is no device plugin is fatal, with no attach', () => {
    const { ctx, kit } = boot();
    const stray = device('stray', { '@': channel(Values.bool()) });

    expect(fatalsOf(ctx, () => kit.bindDevice(tail('a'), stray, { '@': {} }))).not.toEqual([]);
  });

  it('[09 §8] an object whose kind differs from its manifest id is fatal', () => {
    const { ctx, plugins, kit } = boot();
    const wrong = device('beta', { '@': channel(Values.bool()) });
    plugins.add('device', 'alpha', wrong);

    expect(fatalsOf(ctx, () => kit.bindDevice(tail('a'), wrong, { '@': {} }))).not.toEqual([]);
  });

  it('[09 §3.6] an object that fails isDeviceType throws synchronously', () => {
    const { plugins, kit } = boot();
    const broken = { kind: 'broken', fields: null };
    plugins.add('device', 'broken', broken);

    expect(() => {
      // @ts-expect-error -- what a package outside the type check could export
      kit.bindDevice(tail('a'), broken, {});
    }).toThrow(/not a valid DeviceType/);
  });

  it('[09 §8] a required field missing from handlers is fatal', () => {
    const { ctx, kit } = boot();

    expect(fatalsOf(ctx, () => kit.bindDevice(tail('DI', '01'), di, { '@': {} }))).not.toEqual([]);
  });

  it('[09 §8] binds with only some optional() fields supplied', () => {
    const { ctx, plugins, kit } = boot();
    const two = device('two', {
      a: channel(Values.bool()),
      b: optional(channel(Values.bool())),
      c: optional(channel(Values.bool())),
    });
    plugins.add('device', 'two', two);

    const some = kit.bindDevice(tail('x'), two, { a: {}, c: {} });
    const none = bindDi(kit, 'DI.01');

    expect(Object.keys(some.fields).sort()).toEqual(['a', 'c']);
    expect(Object.keys(none.fields).sort()).toEqual(['@', 'debounce']);
    expect(ctx.fatal).toEqual([]);
  });

  it('[09 §8] a duplicate device tail is fatal', () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'ro.01');

    expect(fatalsOf(ctx, () => bindRo(kit, 'ro.01'))).not.toEqual([]);
  });

  it("[09 §3.6] a field's derived tail that duplicates a bound one is fatal", () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'DI.01.debounce');

    expect(fatalsOf(ctx, () => bindDi(kit, 'DI.01'))).not.toEqual([]);
  });

  it('[09 §8] a tail inside a bound device that is no declared field is fatal', () => {
    const { ctx, kit } = boot();
    bindDi(kit, 'DI.01');

    expect(fatalsOf(ctx, () => bindRo(kit, 'DI.01.other'))).not.toEqual([]);
    expect(fatalsOf(ctx, () => bindRo(kit, 'DI.01.other.more'))).not.toEqual([]);
    // a longer last segment is not inside `DI.01`
    expect(fatalsOf(ctx, () => bindRo(kit, 'DI.010'))).toEqual([]);
  });

  it('[09 §3.6] a second DeviceType object under a bound kind is fatal', () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'ro.01');

    expect(fatalsOf(ctx, () => kit.bindDevice(tail('ro.02'), otherRo, { '@': {} }))).not.toEqual(
      [],
    );
  });

  it('[09 §3.6] a second object is still fatal after every device of the kind was unbound', () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'ro.01');
    kit.unbindDevice(tail('ro.01'));

    expect(fatalsOf(ctx, () => kit.bindDevice(tail('ro.02'), otherRo, { '@': {} }))).not.toEqual(
      [],
    );
  });

  it('[09 §3.6] a second device of the same DeviceType object binds', () => {
    const { ctx, kit } = boot();
    bindRo(kit, 'ro.01');

    expect(bindRo(kit, 'ro.02').tail).toBe('ro.02');
    expect(ctx.fatal).toEqual([]);
  });

  it.each([
    ['onSet', { onSet: unused }],
    ['onCall', { onCall: unused }],
  ])('[09 §3.6] %s on a reading is fatal', (_name, handler) => {
    const { ctx, kit } = boot();

    expect(
      fatalsOf(ctx, () => kit.bindDevice(tail('DI', '01'), di, { '@': handler, debounce: {} })),
    ).not.toEqual([]);
  });

  it('[09 §3.6] onCall on a channel is fatal', () => {
    const { ctx, kit } = boot();

    expect(
      fatalsOf(ctx, () => kit.bindDevice(tail('ro'), ro, { '@': { onCall: unused } })),
    ).not.toEqual([]);
  });

  it.each([
    ['onGet', { onGet: unused }],
    ['onSet', { onSet: unused }],
  ])('[09 §3.6] %s on a method is fatal', (_name, handler) => {
    const { ctx, kit } = boot();

    expect(fatalsOf(ctx, () => kit.bindDevice(tail('cmd'), cmd, { '@': handler }))).not.toEqual([]);
  });

  it.each(['*', 'ro.*', 'ro.*.a'])('[09 §8] the tail %s with a `*` segment is fatal', (at) => {
    const { ctx, kit } = boot();

    expect(fatalsOf(ctx, () => bindRo(kit, at))).not.toEqual([]);
  });

  it('[09 §3.6] the BoundDevice has one handle per bound field', () => {
    const { kit } = boot();

    const bound = bindDi(kit, 'DI.01');

    expect(bound.tail).toBe('DI.01');
    expect(bound.kind).toBe('di');
    expect(Object.keys(bound.fields).sort()).toEqual(['@', 'debounce']);
    expect(bound.fields['@']?.tail).toBe('DI.01');
    expect(bound.fields.debounce?.tail).toBe('DI.01.debounce');
    expect(bound.fields['@']).toHaveProperty('emit', expect.any(Function));
    expect(bound.fields.debounce).toHaveProperty('emit', expect.any(Function));
  });

  it("[09 §3.6] a device without '@' binds, its handles at tail.key", () => {
    const { ctx, kit } = boot();

    const bound = kit.bindDevice(tail('bus'), bus, { input: {}, output: {} });

    expect(bound.fields.input?.tail).toBe('bus.input');
    expect(bound.fields.output?.tail).toBe('bus.output');
    expect(ctx.fatal).toEqual([]);
  });

  it('[09 §8] label and group are as given, with no key when not given', () => {
    const { kit } = boot();
    kit.defineGroup(groupId('g'), { label: { en: 'Group' } });

    const named = bindRo(kit, 'ro.01', { label: 'RO1.1', group: groupId('g') });
    const plain = bindRo(kit, 'ro.02');

    expect(named).toMatchObject({ label: 'RO1.1', group: 'g' });
    expect(plain).not.toHaveProperty('label');
    expect(plain).not.toHaveProperty('group');
  });

  it('[09 §3.6] onGet, onSet and onCall wire a fitting field after bindDevice', () => {
    const { ctx, kit } = boot();
    const relay = kit.bindDevice(tail('ro'), ro, { '@': {} }).fields['@'];
    const call = kit.bindDevice(tail('cmd'), cmd, { '@': {} }).fields['@'];
    if (relay === undefined || call === undefined) throw new Error('a field is not bound');

    expect(() => {
      kit.onGet(relay, () => true);
      kit.onSet(relay, (value: boolean) => value);
      kit.onCall(call, () => Promise.resolve({ ok: true, result: true }));
    }).not.toThrow();
    expect(ctx.fatal).toEqual([]);
  });
});
