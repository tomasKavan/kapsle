import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';

import { driverId, tail, watchDevice, type DeviceRef, type KindEntry } from './index.js';
import { AO, DI, FixtureSource, ref } from './testing/introspection-fixtures.js';

const TAIL = tail('DI.01');

async function watch(source: FixtureSource) {
  // True while the tail is bound and has no label 'bad'.
  const check = vi.fn<(r: DeviceRef | null, kind: KindEntry | undefined) => boolean>(
    (r) => r !== null && r.label !== 'bad',
  );
  const onResult = vi.fn<(ok: boolean) => void>();
  const stop = watchDevice(source, TAIL, check, onResult);
  await setImmediate();
  return { check, onResult, stop };
}

describe('watchDevice()', () => {
  it('[09 §8] calls onResult once at first', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    source.holdNextGet();
    const { onResult } = await watch(source);

    source.release();
    await setImmediate();

    expect(onResult.mock.calls).toEqual([[true]]);
  });

  it('[09 §8] calls onResult once at first also when the check fails', async () => {
    const { onResult } = await watch(new FixtureSource());

    expect(onResult.mock.calls).toEqual([[false]]);
  });

  it('[09 §8] calls onResult again exactly once when the result flips', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { check, onResult } = await watch(source);

    source.change({ 'DI.01': ref('DI.01', 'DI', 'still fine') });
    await setImmediate();

    expect(check).toHaveBeenCalledTimes(2);
    expect(onResult.mock.calls).toEqual([[true]]);

    source.change({ 'DI.01': ref('DI.01', 'DI', 'bad') });
    await setImmediate();
    source.change({ 'DI.01': null });
    await setImmediate();

    expect(onResult.mock.calls).toEqual([[true], [false]]);
  });

  it('[09 §8] does not run check for a change that does not name the tail', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { check, onResult } = await watch(source);

    source.change({ 'DI.02': ref('DI.02') });
    source.change({ 'DI.02': null });
    await setImmediate();

    expect(check).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledTimes(1);
  });

  it('[09 §6] runs check with the ref and KindEntry of a full and of a change', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { check } = await watch(source);

    expect(check).toHaveBeenLastCalledWith(ref('DI.01'), DI);

    // Same kind: the change carries no `kinds`, the held one is used.
    source.change({ 'DI.01': ref('DI.01', 'DI', 'new') });
    await setImmediate();
    expect(check).toHaveBeenLastCalledWith(ref('DI.01', 'DI', 'new'), DI);

    source.change({ 'DI.01': null });
    await setImmediate();
    expect(check).toHaveBeenLastCalledWith(null, undefined);

    source.change({ 'DI.01': ref('DI.01', 'AO') }, { kinds: { AO } });
    await setImmediate();
    expect(check).toHaveBeenLastCalledWith(ref('DI.01', 'AO'), AO);
    expect(source.gets).toHaveLength(1);
  });

  it('[09 §6] runs check again for a later full', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { check, onResult } = await watch(source);

    source.restart();
    source.change({ 'DI.02': ref('DI.02') });
    await setImmediate();

    expect(check).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenLastCalledWith(ref('DI.01'), DI);
    expect(onResult).toHaveBeenCalledTimes(1);
  });

  it('[09 §6] runs check with null and undefined for a tail a full does not have', async () => {
    const { check } = await watch(new FixtureSource([ref('DI.02')]));

    expect(check.mock.calls).toEqual([[null, undefined]]);
  });

  it('[09 §6] re-bound to a kind it neither holds nor gets: get() for a full', async () => {
    // AO is bound elsewhere already, so the change that re-binds the tail carries no `kinds`.
    const source = new FixtureSource([ref('DI.01'), ref('AO.01', 'AO')], { DI, AO });
    const { check } = await watch(source);

    source.change({ 'DI.01': ref('DI.01', 'AO') });
    await setImmediate();

    expect(source.gets).toEqual([undefined, undefined]);
    expect(check).toHaveBeenLastCalledWith(ref('DI.01', 'AO'), AO);
    expect(check).not.toHaveBeenCalledWith(ref('DI.01', 'AO'), undefined);
    expect(check).not.toHaveBeenCalledWith(ref('DI.01', 'AO'), DI);
  });

  it('[09 §6] a full that is no driver-kit table has no device at the tail', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { check, onResult } = await watch(source);

    // The driver was reloaded as one not built on driver-kit (09 §5).
    const foreign = {
      driverId: driverId('drv'),
      driverTypeName: 'other',
      type: 'other',
      form: 'full' as const,
      generation: { epoch: 'e2', n: 0 },
    };
    source.push(foreign);
    await setImmediate();

    expect(check).toHaveBeenLastCalledWith(null, undefined);
    expect(onResult.mock.calls).toEqual([[true], [false]]);
  });

  it('[09 §6] a change it cannot read: get() for a full', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { check, onResult } = await watch(source);

    const change = source.change({ 'DI.01': null }, { dropped: true });
    // Its header is good, so it is followed; its `devices` can't be read.
    const garbled = { ...change, devices: 'garbled' };
    source.push(garbled);
    await setImmediate();

    expect(source.gets).toEqual([undefined, undefined]);
    expect(check.mock.calls).toEqual([
      [ref('DI.01'), DI],
      [null, undefined],
    ]);
    expect(onResult.mock.calls).toEqual([[true], [false]]);
  });

  it('[09 §6] a rejected get() keeps the last result; a later change is checked', async () => {
    const source = new FixtureSource([ref('DI.01'), ref('AO.01', 'AO')], { DI, AO });
    const { check, onResult } = await watch(source);
    const get = vi.spyOn(source, 'get').mockRejectedValueOnce(new Error('link down'));

    // A kind it neither holds nor gets, so it needs a full.
    source.change({ 'DI.01': ref('DI.01', 'AO') });
    await setImmediate();

    expect(get).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(onResult.mock.calls).toEqual([[true]]);

    source.change({ 'DI.01': null });
    await setImmediate();

    expect(onResult.mock.calls).toEqual([[true], [false]]);
  });

  it('[09 §6] unsubscribe stops it', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { check, onResult, stop } = await watch(source);

    stop();
    source.change({ 'DI.01': null });
    await setImmediate();

    expect(source.watchers).toBe(0);
    expect(check).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledTimes(1);
  });

  it('[09 §8] is false while the tail is listed, whatever check says', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    source.unreachable(['DI.01']);
    const { onResult } = await watch(source);

    source.change({ 'DI.01': ref('DI.01', 'DI', 'still fine') });
    source.restart();
    source.change({ 'DI.02': ref('DI.02') });
    await setImmediate();

    expect(onResult.mock.calls).toEqual([[false]]);
  });

  it('[09 §6] is true again once the tail leaves the list', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { onResult } = await watch(source);

    source.unreachable(['DI.01']);
    await setImmediate();
    source.unreachable([]);
    await setImmediate();

    expect(onResult.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('[09 §6] a list change that does not flip the result calls nothing', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { onResult } = await watch(source);

    source.unreachable(['DI.02']);
    await setImmediate();
    expect(onResult.mock.calls).toEqual([[true]]);

    source.unreachable(['DI.01']);
    await setImmediate();
    expect(onResult.mock.calls).toEqual([[true], [false]]);

    source.unreachable(['DI.01', 'DI.02']);
    // The check fails too, so leaving the list does not flip the result.
    source.change({ 'DI.01': ref('DI.01', 'DI', 'bad') });
    await setImmediate();
    source.unreachable([]);
    source.unreachable(['DI.01']);
    await setImmediate();

    expect(onResult.mock.calls).toEqual([[true], [false]]);
  });

  it('[09 §6] calls onResult first only after the list, when introspection answers first', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    source.holdList();
    const { onResult } = await watch(source);

    expect(onResult).not.toHaveBeenCalled();
    source.releaseList();
    await setImmediate();

    expect(onResult.mock.calls).toEqual([[true]]);
  });

  it('[09 §6] calls onResult first only after introspection, when the list answers first', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    source.unreachable(['DI.01']);
    source.holdNextGet();
    const { onResult } = await watch(source);

    expect(onResult).not.toHaveBeenCalled();
    source.release();
    await setImmediate();

    expect(onResult.mock.calls).toEqual([[false]]);
  });

  it('[09 §6] works with a source that answers [] once (driver without $unreachable)', async () => {
    // The fake sends the list once, and again only when `unreachable()` is called.
    const source = new FixtureSource([ref('DI.01')]);
    const { onResult } = await watch(source);

    expect(source.unreachableWatchers).toBe(1);
    source.change({ 'DI.01': null });
    await setImmediate();
    source.change({ 'DI.01': ref('DI.01') }, { kinds: { DI } });
    await setImmediate();

    expect(onResult.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('[09 §6] unsubscribe also stops watchUnreachable', async () => {
    const source = new FixtureSource([ref('DI.01')]);
    const { onResult, stop } = await watch(source);
    expect(source.unreachableWatchers).toBe(1);

    stop();
    source.unreachable(['DI.01']);
    await setImmediate();

    expect(source.unreachableWatchers).toBe(0);
    expect(onResult.mock.calls).toEqual([[true]]);
  });
});
