import { tail } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import type { DriverKit } from './driver-kit.js';
import { boot, di, ro } from './testing/bind-fixtures.js';

const bindBoth = (kit: DriverKit) => {
  kit.bindDevice(tail('DI.01'), di, { '@': {}, debounce: {} });
  kit.bindDevice(tail('ro.01'), ro, { '@': {} });
};

const tails = (kit: DriverKit) =>
  kit
    .list()
    .map((bound) => bound.tail)
    .sort();

describe('the device table', () => {
  it('[09 §8] list() has one entry per device, with bound fields only', () => {
    const { kit } = boot();
    bindBoth(kit);

    expect(tails(kit)).toEqual(['DI.01', 'ro.01']);
    const bound = kit.list().find((entry) => entry.tail === 'DI.01');
    expect(Object.keys(bound?.fields ?? {}).sort()).toEqual(['@', 'debounce']);
  });

  it('[09 §8] find() answers on a device tail only', () => {
    const { kit } = boot();
    bindBoth(kit);

    expect(kit.find(tail('DI.01'))).toMatchObject({ tail: 'DI.01', kind: 'di' });
    expect(kit.find(tail('DI.01.debounce'))).toBeUndefined();
    expect(kit.find(tail('DI.02'))).toBeUndefined();
  });

  it('[09 §8] a typed find with the same kind answers the device', () => {
    const { kit } = boot();
    bindBoth(kit);

    expect(kit.find(tail('DI.01'), di)?.fields.debounce?.tail).toBe('DI.01.debounce');
  });

  it('[09 §8] a typed find with another kind throws', () => {
    const { kit } = boot();
    bindBoth(kit);

    expect(() => kit.find(tail('DI.01'), ro)).toThrow();
  });

  it('[09 §8] unbindDevice removes the device and every sibling', () => {
    const { kit } = boot();
    bindBoth(kit);

    kit.unbindDevice(tail('DI.01'));

    expect(tails(kit)).toEqual(['ro.01']);
    expect(kit.find(tail('DI.01'))).toBeUndefined();
    expect(kit.find(tail('DI.01.debounce'))).toBeUndefined();
  });

  it('[09 §3.6] an unbound tail can be bound again, its sibling tails too', () => {
    const { ctx, kit } = boot();
    bindBoth(kit);
    kit.unbindDevice(tail('DI.01'));

    kit.bindDevice(tail('DI.01.debounce'), ro, { '@': {} });
    kit.unbindDevice(tail('DI.01.debounce'));
    kit.bindDevice(tail('DI.01'), di, { '@': {}, debounce: {} });

    expect(tails(kit)).toEqual(['DI.01', 'ro.01']);
    expect(ctx.fatal).toEqual([]);
  });
});
