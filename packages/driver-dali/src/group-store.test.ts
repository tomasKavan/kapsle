import { describe, expect, it } from 'vitest';

import { DaliFrames } from './frames.js';
import { bodyOf } from './testing/gear-fixtures.js';
import { G2, gearTail, GROUP, groupRig, set } from './testing/group-fixtures.js';

const READS = ['get', 'has', 'list'];

describe('the record of a group', () => {
  it.each([
    { field: 'fadeTime', value: 5 },
    { field: 'fadeRate', value: 9 },
  ])(
    '[18 §12] a SET of `$field` writes it and its members’ in one `batch`',
    async ({ field, value }) => {
      const setup = await groupRig();
      const before = setup.kv.calls.length;

      bodyOf(await setup.rig.set(`${GROUP}.${field}`, value));

      const writes = setup.kv.calls.slice(before).filter((c) => !READS.includes(c.method));
      expect(writes.map((c) => c.method)).toEqual(['batch']);
      expect([...setup.kv.data].sort()).toEqual([
        [gearTail(5), { [field]: value }],
        [gearTail(6), {}],
        [gearTail(7), { [field]: value }],
        [GROUP, { [field]: value }],
      ]);
    },
  );

  it('[18 §11.1] a second SET keeps the other field', async () => {
    const setup = await groupRig();

    await set(setup, `${GROUP}.fadeRate`, 9);
    await set(setup, `${GROUP}.fadeTime`, 5);

    expect(setup.kv.data.get(GROUP)).toEqual({ fadeTime: 5, fadeRate: 9 });
    expect(setup.kv.data.get(gearTail(5))).toEqual({ fadeTime: 5, fadeRate: 9 });
  });

  it('[18 §11.1] a SET of a level and a tapped frame store nothing', async () => {
    const setup = await groupRig();

    await set(setup, GROUP, { intensity: 100 });
    await set(setup, `${GROUP}.powerOnLevel`, 90);
    await set(setup, `${GROUP}.systemFailureLevel`, 90);
    setup.bus.tap(DaliFrames.dapc(G2, 120));
    setup.bus.tap(DaliFrames.setDtr(7));
    setup.bus.tap(DaliFrames.storeDtrAsFadeTime(G2));
    await setup.rig.settle();

    expect(setup.kv.calls.filter((c) => !READS.includes(c.method))).toEqual([]);
  });
});
