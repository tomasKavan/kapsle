import { setImmediate } from 'node:timers/promises';

import type { CallOutcome } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { DaliFrames } from '../frames.js';
import type {
  DaliBusExceptionKind,
  DaliBusHealth,
  DaliBusTransaction,
  DaliFrame,
} from '../index.js';
import { FakeDaliController } from './index.js';

const gear = { kind: 'short', address: 5 } as const;
const low = DaliFrames.dapc(gear, 1);
const high = DaliFrames.dapc(gear, 200);

const transaction = (forward: DaliFrame): DaliBusTransaction => ({
  forward,
  origin: 'other',
  observedAt: new Date(0),
});

const answer = (detail: string): CallOutcome<DaliBusTransaction, DaliBusExceptionKind> => ({
  ok: false,
  kind: 'timeout',
  detail,
});

describe('FakeDaliController', () => {
  it('[18 §12.1] reply matches by part of a frame; the first match wins', async () => {
    const bus = new FakeDaliController();
    bus.reply({ dataByte: 200 }, answer('by data'));
    bus.reply({ addressByte: low.addressByte }, answer('by address'));
    bus.reply({ dataByte: 200 }, answer('later'));

    await expect(bus.send(high)).resolves.toEqual(answer('by data'));
    await expect(bus.send(low)).resolves.toEqual(answer('by address'));
  });

  it('[18 §12.1] reply matches by predicate', async () => {
    const bus = new FakeDaliController();
    bus.reply((f) => f.sendTwice, answer('twice'));
    bus.reply(() => true, answer('any'));

    await expect(bus.send(DaliFrames.reset(gear))).resolves.toEqual(answer('twice'));
    await expect(bus.send(low)).resolves.toEqual(answer('any'));
  });

  it('[18 §12.1] a frame nobody matches throws', async () => {
    const bus = new FakeDaliController();
    bus.reply({ dataByte: 200 }, answer('high'));

    await expect(bus.send(low)).rejects.toThrow('no reply');
  });

  it('[18 §12.1] sent holds every frame with its options, in order', async () => {
    const bus = new FakeDaliController();
    bus.reply(() => true, answer('any'));

    await bus.send(low, { more: true, priority: 'set' });
    await bus.send(high);

    expect(bus.sent).toStrictEqual([{ frame: low, more: true, priority: 'set' }, { frame: high }]);
  });

  it('[18 §12.1] hold keeps send pending until the returned function runs', async () => {
    const bus = new FakeDaliController();
    bus.reply(() => true, answer('any'));
    const release = bus.hold({ dataByte: 1 });
    let settled = false;

    const held = bus.send(low).then((outcome) => {
      settled = true;
      return outcome;
    });
    await expect(bus.send(high)).resolves.toEqual(answer('any'));
    await setImmediate();
    expect(settled).toBe(false);
    release();

    await expect(held).resolves.toEqual(answer('any'));
  });

  it('[18 §12.1] traffic calls onTraffic', () => {
    const bus = new FakeDaliController();
    const seen: DaliBusTransaction[] = [];
    bus.onTraffic((t) => seen.push(t));

    bus.traffic(transaction(low));

    expect(seen).toEqual([transaction(low)]);
  });

  it('[18 §12.1] health sets health() and calls onHealth', () => {
    const bus = new FakeDaliController();
    const seen: DaliBusHealth[] = [];
    bus.onHealth((h) => seen.push(h));
    expect(bus.health()).toEqual({ state: 'unknown', lastGoodAt: null });
    const degraded: DaliBusHealth = {
      state: 'degraded',
      detail: 'short-circuit',
      lastGoodAt: new Date(0),
    };

    bus.health(degraded);

    expect(bus.health()).toEqual(degraded);
    expect(seen).toEqual([degraded]);
  });

  it('[18 §12.1] state is new, then open, then closed', async () => {
    const bus = new FakeDaliController();
    expect(bus.state).toBe('new');

    await bus.open();
    expect(bus.state).toBe('open');

    await bus.close();
    expect(bus.state).toBe('closed');
  });

  it('[18 §12.1] queue is absent by default, else as given', () => {
    expect(new FakeDaliController().queue).toBeUndefined();
    expect(new FakeDaliController({ queue: { depth: 4, priorities: true } }).queue).toEqual({
      depth: 4,
      priorities: true,
    });
  });
});
