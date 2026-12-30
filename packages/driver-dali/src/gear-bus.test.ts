import { describe, expect, it } from 'vitest';

import { DaliFrames } from './frames.js';
import { expectError, gearRig, gearTails, getBody, short } from './testing/gear-fixtures.js';

const G5 = short(5);
const BOTH = { 'bus.0.gear.5': {}, 'bus.1.gear.5': {} };

describe('gears of two buses', () => {
  it('[18 §12] each bus has its own gears', async () => {
    const { rig } = await gearRig({ records: {}, twoBuses: true });

    await rig.call('commissioning.saveDevice', { busIndex: 1, shortAddr: 5 });
    expect(await gearTails(rig)).toEqual(['bus.1.gear.5']);

    await rig.call('commissioning.saveDevice', { busIndex: 0, shortAddr: 5 });
    await rig.call('commissioning.removeGear', { busIndex: 1, shortAddr: 5 });
    expect(await gearTails(rig)).toEqual(['bus.0.gear.5']);
  });

  it('[18 §12] a SET goes to the bus of its gear only', async () => {
    const { rig, bus, other } = await gearRig({ records: BOTH, twoBuses: true });
    bus.clear();
    other.clear();

    await rig.set('bus.1.gear.5', { intensity: 100 });

    expect(other.frames()).toEqual([DaliFrames.dapc(G5, 100)]);
    expect(bus.frames()).toEqual([]);
    expectError(await rig.get('bus.0.gear.5'), 'unreachable');
  });

  it('[18 §12] traffic on bus 0 never updates bus 1', async () => {
    const { rig, bus } = await gearRig({ records: BOTH, twoBuses: true });

    bus.tap(DaliFrames.dapc(G5, 120));
    bus.tap(DaliFrames.setDtr(7));
    bus.tap(DaliFrames.storeDtrAsFadeTime(G5));
    await rig.settle();

    expect(await getBody(rig, 'bus.0.gear.5')).toEqual({ intensity: 120 });
    expectError(await rig.get('bus.1.gear.5'), 'unreachable');
    expectError(await rig.get('bus.1.gear.5.fadeTime'), 'unreachable');
    expect(rig.emitted('bus.1.gear.5')).toEqual([]);
  });
});
