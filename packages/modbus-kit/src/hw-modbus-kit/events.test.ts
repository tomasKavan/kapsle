import { setImmediate } from 'node:timers/promises';

import { millis } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import {
  block,
  boot,
  bound,
  definition,
  emitted,
  flag,
  get,
  nextScan,
  RATE,
  RATES,
  request,
  scanned,
} from '../testing/hw-fixtures.js';
import type { FakeModbusTransport } from '../testing/fake-modbus-transport.js';
import type { ModbusKindBinder } from './modbus-kind-binder.js';

const reg = (addr: number) => ({ holdingReg: { addr, encoding: 'uint16' } });

const FLAGS = { kind: 'acme.flag', count: 2, value: { coil: { addr: 0 } } };

const INPUT = {
  kind: 'acme.input',
  count: 1,
  value: { holdingReg: { addr: 0, encoding: 'bool', bitOffset: 0 } },
  counter: { holdingReg: { addr: 1, encoding: 'uint32' } },
  debounce: reg(3),
};

/** Two flags on block `coils`, a reading on block `io`. */
const DEF = definition(
  [FLAGS, INPUT],
  [block('coils', 'coil', 0, 2), block('io', 'holdingReg', 0, 4)],
);

const memory = (tx: FakeModbusTransport): void => {
  tx.unit(1, { coils: { 0: false, 1: false }, holdingRegisters: { 0: 1, 1: 42, 2: 0, 3: 5 } });
};

const FLAG_1 = '1.acme.flag.01';
const FLAG_2 = '1.acme.flag.02';
const IN = '1.acme.input.01';

/** `value` on block `coils`, `mode` and `duty` on block `io`. */
const SPLIT = definition(
  [
    {
      kind: 'acme.output',
      count: 1,
      value: { coil: { addr: 0 } },
      mode: {
        ...reg(2),
        options: [
          { code: 0, variant: 'bool' },
          { code: 1, variant: 'pwm' },
        ],
      },
      pwm: { value: reg(3) },
    },
  ],
  [block('coils', 'coil', 0, 1), block('io', 'holdingReg', 2, 2)],
);

const splitMemory =
  (mode: number) =>
  (tx: FakeModbusTransport): void => {
    tx.unit(1, { coils: { 0: false }, holdingRegisters: { 2: mode, 3: 100 } });
  };

const OUT = '1.acme.output.01';

/** A world in which every block was scanned, and the number of events so far. */
async function settled(...args: Parameters<typeof scanned>) {
  const world = await scanned(...args);
  await setImmediate();
  return { ...world, from: world.ctx.messaging.events.length };
}

describe('events', () => {
  it('[12 §9] a scan that changes one channel of a block emits that one only', async () => {
    const { ctx, tx, from } = await settled(DEF, memory);

    tx.unit(1).coils.set(0, true);
    await nextScan(ctx);

    expect(emitted(ctx, FLAG_1, from)).toEqual([true]);
    expect(emitted(ctx, FLAG_2, from)).toEqual([]);
    expect(emitted(ctx, IN, from)).toEqual([]);
  });

  it('[12 §9] the first scan emits each subscribeable field that got a value, no other', async () => {
    const { ctx } = await scanned(DEF, (tx) => {
      // The unit lacks the registers, so block `io` never succeeds.
      tx.unit(1, { coils: { 0: true, 1: false } });
    });

    expect(emitted(ctx, FLAG_1)).toContain(true);
    expect(emitted(ctx, FLAG_2)).toContain(false);
    expect(emitted(ctx, IN)).toEqual([]);
    expect(emitted(ctx, `${IN}.debounce`)).toEqual([]);
  });

  it('[12 §9] the same words emit nothing, although `readAt` is new', async () => {
    const { ctx, tx, from } = await settled(DEF, memory);
    const before = await get(ctx, IN);
    const calls = tx.calls.length;

    await ctx.clock.advance(millis(3 * RATE));

    expect(tx.calls.length).toBeGreaterThan(calls);
    expect(await get(ctx, IN)).not.toEqual(before);
    expect(ctx.messaging.events.slice(from)).toEqual([]);
  });

  it('[12 §9] the first failed scan emits the readings, stale, and no channel', async () => {
    const { ctx, tx, from } = await settled(DEF, memory);

    // Register 3: only block `io` reaches it.
    tx.unit(1).fail('timeout', { address: 3 });
    await nextScan(ctx);

    expect(emitted(ctx, IN, from)).toMatchObject([{ polled: { stale: true } }]);
    expect(emitted(ctx, FLAG_1, from)).toEqual([]);
    expect(emitted(ctx, FLAG_2, from)).toEqual([]);
  });

  it('[12 §9] the next failed scan emits nothing', async () => {
    const { ctx, tx } = await settled(DEF, memory);
    tx.unit(1).fail('timeout', { address: 3, times: 2 });
    await nextScan(ctx);
    const from = ctx.messaging.events.length;

    await nextScan(ctx);

    expect(ctx.messaging.events.slice(from)).toEqual([]);
  });

  it('[12 §9] a `SET` emits the new value at once; the scan after it emits nothing', async () => {
    const { ctx, from } = await settled(DEF, memory);

    await request(ctx, 'SET', FLAG_1, true);
    await setImmediate();
    expect(emitted(ctx, FLAG_1, from)).toEqual([true]);
    await nextScan(ctx);

    expect(emitted(ctx, FLAG_1, from)).toEqual([true]);
  });

  it('[12 §9] a `SET` of several writes emits once, after the last', async () => {
    const { ctx, from } = await settled(SPLIT, splitMemory(0));

    await request(ctx, 'SET', OUT, { mode: 'pwm', value: 200 });
    await setImmediate();

    expect(emitted(ctx, OUT, from)).toEqual([{ mode: 'pwm', value: 200 }]);
  });

  it('[12 §9] a failed `SET` emits nothing', async () => {
    const { ctx, tx, from } = await settled(SPLIT, splitMemory(0));
    // The duty is written, the mode is not.
    tx.unit(1).fail('slave-device-busy', { address: 2 });

    const res = await request(ctx, 'SET', OUT, { mode: 'pwm', value: 200 });
    await setImmediate();

    expect(res.ok).toBe(false);
    expect(emitted(ctx, OUT, from)).toEqual([]);
  });

  it('[12 §9] a field on two blocks is emitted when either changes its value', async () => {
    const { ctx, tx, from } = await settled(SPLIT, splitMemory(0));

    tx.unit(1).coils.set(0, true);
    await nextScan(ctx);
    tx.unit(1).holdingRegisters.set(2, 1);
    await nextScan(ctx);

    expect(emitted(ctx, OUT, from)).toEqual([
      { mode: 'bool', value: true },
      { mode: 'pwm', value: 100 },
    ]);
  });

  /** One flag on block `coils`, read by a binder's `onGet`. */
  const withOnGet = (onGet: (coil: boolean) => boolean | Promise<boolean>) => {
    const binder: ModbusKindBinder<typeof flag.fields> = {
      kind: 'acme.flag',
      bind: ({ cache }, feature) => {
        const node = feature.channels[0]?.fields['@'];
        if (node?.type !== 'value') throw new Error('no value node');
        return {
          '@': {
            onGet: () => onGet(cache.get(node.read) === true),
            onSet: (value: boolean) => value,
          },
        };
      },
    };
    return (c: Awaited<ReturnType<typeof boot>>['ctx']) => {
      c.plugins.add('modbus-binder', binder.kind, binder);
    };
  };
  const ONE = definition([{ ...FLAGS, count: 1 }], [block('coils', 'coil', 0, 1)]);
  const off = (tx: FakeModbusTransport): void => {
    tx.unit(1, { coils: { 0: false } });
  };

  it('[12 §9] an async `onGet` emits its answer, and a later change stays behind it', async () => {
    let hold = false;
    const held: (() => void)[] = [];
    const onGet = (coil: boolean): Promise<boolean> =>
      new Promise((resolve) => {
        const answer = () => {
          resolve(coil);
        };
        // The first change after the start answers late.
        if (hold && held.length === 0) held.push(answer);
        else answer();
      });
    const { ctx, tx, from } = await settled(ONE, off, withOnGet(onGet));

    hold = true;
    tx.unit(1).coils.set(0, true);
    await nextScan(ctx);
    tx.unit(1).coils.set(0, false);
    await nextScan(ctx);
    for (const answer of held) answer();
    await setImmediate();

    expect(emitted(ctx, FLAG_1, from)).toEqual([true, false]);
  });

  it('[12 §9] an `onGet` that fails is logged, and nothing is emitted', async () => {
    let broken = false;
    const onGet = (coil: boolean): boolean => {
      if (broken) throw new Error('binder bug');
      return coil;
    };
    const { ctx, tx, from } = await settled(ONE, off, withOnGet(onGet));
    const logged = ctx.log.entries.length;

    broken = true;
    tx.unit(1).coils.set(0, true);
    await nextScan(ctx);
    await setImmediate();

    expect(emitted(ctx, FLAG_1, from)).toEqual([]);
    expect(
      ctx.log.entries.slice(logged).filter(({ level }) => level === 'warn' || level === 'error'),
    ).not.toEqual([]);
  });

  it('[12 §9] an async `onGet` that rejects is logged, and nothing is emitted', async () => {
    let broken = false;
    const onGet = (coil: boolean): Promise<boolean> =>
      broken ? Promise.reject(new Error('binder bug')) : Promise.resolve(coil);
    const { ctx, tx, from } = await settled(ONE, off, withOnGet(onGet));
    const logged = ctx.log.entries.length;

    broken = true;
    tx.unit(1).coils.set(0, true);
    await nextScan(ctx);
    await setImmediate();

    expect(emitted(ctx, FLAG_1, from)).toEqual([]);
    expect(
      ctx.log.entries.slice(logged).filter(({ level }) => level === 'warn' || level === 'error'),
    ).not.toEqual([]);
  });

  it('[12 §13] `unbind()` between the starts of two blocks: the second is never read', async () => {
    const { ctx, tx, binding } = await bound(DEF, memory);

    binding.markReady();
    // The second of two blocks starts half of the shortest rate after the first.
    await ctx.clock.advance(millis(RATE / 4));
    binding.unbind();
    await ctx.clock.advance(millis(3 * RATE));

    expect(tx.calls.map(({ method }) => method)).toEqual(['readCoils']);
  });

  it('[12 §13] `unbind()` before the first block starts: no read, no event', async () => {
    const { ctx, tx, binding } = await bound(DEF, memory);
    const from = ctx.messaging.events.length;

    binding.markReady();
    binding.unbind();
    await ctx.clock.advance(millis(3 * RATE));

    expect(tx.calls).toEqual([]);
    expect(emitted(ctx, FLAG_1, from)).toEqual([]);
    expect(emitted(ctx, IN, from)).toEqual([]);
  });

  it('[12 §13] `unbind()` during a read: its answer emits nothing', async () => {
    const { ctx, tx, binding } = await settled(DEF, memory);
    tx.unit(1).delay(500);
    tx.unit(1).coils.set(0, true);
    const calls = tx.calls.length;
    await ctx.clock.advance(millis(RATE));
    // Step to the moment a read is on the wire.
    while (tx.calls.length === calls) await ctx.clock.advance(millis(50));
    const from = ctx.messaging.events.length;

    binding.unbind();
    await ctx.clock.advance(millis(3 * RATE));

    expect(emitted(ctx, FLAG_1, from)).toEqual([]);
    expect(emitted(ctx, IN, from)).toEqual([]);
  });

  it('[12 §9] a field with a binder’s `onGet` emits what that `GET` answers', async () => {
    const { ctx, kit, hw, tx } = await boot();
    // The opposite of the coil, so that only the binder gives it.
    const binder: ModbusKindBinder<typeof flag.fields> = {
      kind: 'acme.flag',
      bind: ({ cache }, feature) => {
        const node = feature.channels[0]?.fields['@'];
        if (node?.type !== 'value') throw new Error('no value node');
        return {
          '@': {
            onGet: () => cache.get(node.read) !== true,
            onSet: (value: boolean) => value,
          },
        };
      },
    };
    ctx.plugins.add('modbus-binder', binder.kind, binder);
    tx.unit(1, { coils: { 0: false } });
    const def = definition([{ ...FLAGS, count: 1 }], [block('coils', 'coil', 0, 1)]);
    const loaded = await hw.resolveDefinition(def);
    if (!loaded.ok) throw new Error(`rejected: ${JSON.stringify(loaded.issues)}`);
    hw.bindTypeInfo(1, def, { en: 'Unit 1' });
    const binding = hw.bindDefinition(1, loaded.value, RATES, { en: 'Unit 1' });
    kit.attach();
    binding.markReady();
    await ctx.clock.advance(millis(2 * RATE));
    const from = ctx.messaging.events.length;

    tx.unit(1).coils.set(0, true);
    await nextScan(ctx);

    expect(await get(ctx, FLAG_1)).toBe(false);
    expect(emitted(ctx, FLAG_1, from)).toEqual([false]);
  });
});
