import { tail } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { boot, ro } from './testing/bind-fixtures.js';

describe('resolveDeviceKind', () => {
  it('[09 §8] answers the object of the registry, which binds like the direct import', async () => {
    const { ctx, kit } = boot();

    const resolved = await kit.resolveDeviceKind<typeof ro>('ro');
    kit.bindDevice(tail('ro.01'), resolved, { '@': {} });
    kit.bindDevice(tail('ro.02'), ro, { '@': {} });

    expect(resolved).toBe(ro);
    expect(kit.list().map((bound) => bound.kind)).toEqual(['ro', 'ro']);
    expect(ctx.fatal).toEqual([]);
  });

  it('[09 §8] a second call answers the same object, loaded once', async () => {
    const { plugins, kit } = boot();

    const first = await kit.resolveDeviceKind('ro');
    const second = await kit.resolveDeviceKind('ro');

    expect(second).toBe(first);
    expect(plugins.loads).toEqual([['device', 'ro']]);
  });

  it('[09 §8] an unknown id rejects, naming it', async () => {
    const { kit } = boot();

    await expect(kit.resolveDeviceKind('nope')).rejects.toThrow('nope');
  });
});
