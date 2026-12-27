import { setImmediate } from 'node:timers/promises';

import { createKit, millis } from '@kapsle/module-sdk';
import { describe, expect, it, vi } from 'vitest';

import {
  block,
  bound,
  definition,
  emitted,
  get,
  nextScan,
  RATE,
  request,
  scanned,
  unreachable,
} from '../testing/hw-fixtures.js';
import type { FakeModbusTransport } from '../testing/fake-modbus-transport.js';

const flags = (count: number, at: number) => ({
  kind: 'acme.flag',
  count,
  value: { coil: { addr: at } },
});

const reg = (addr: number) => ({ holdingReg: { addr, encoding: 'uint16' } });

const INPUT = {
  kind: 'acme.input',
  count: 1,
  value: { holdingReg: { addr: 0, encoding: 'bool', bitOffset: 0 } },
  counter: { holdingReg: { addr: 1, encoding: 'uint32' } },
  debounce: reg(3),
};

/** A reading on block `io`, a flag on block `coils`. */
const TWO = definition(
  [INPUT, flags(1, 0)],
  [block('io', 'holdingReg', 0, 4), block('coils', 'coil', 0, 1)],
);

const twoMemory = (tx: FakeModbusTransport): void => {
  tx.unit(1, { holdingRegisters: { 0: 1, 1: 42, 2: 0, 3: 5 }, coils: { 0: false } });
};

const OUTPUTS = definition(
  [
    {
      kind: 'acme.output',
      count: 2,
      value: { holdingReg: { addr: 0, encoding: 'bool', bitOffset: 0 } },
      mode: {
        ...reg(2),
        options: [
          { code: 0, variant: 'bool' },
          { code: 1, variant: 'pwm' },
        ],
      },
      pwm: { value: reg(10) },
    },
  ],
  [block('io', 'holdingReg', 0, 12)],
);

/** Both outputs in mode `bool`; `modes` overrides the first one's. */
const outputMemory =
  (mode = 0) =>
  (tx: FakeModbusTransport): void => {
    const registers = Object.fromEntries(Array.from({ length: 12 }, (_, at) => [at, 0]));
    tx.unit(1, { holdingRegisters: { ...registers, 2: mode } });
  };

const reads = (tx: FakeModbusTransport) =>
  tx.calls.filter((each) => each.method.startsWith('read'));

describe('the scan cache', () => {
  it('[12 §9] before the first scan: `unreachable`, never `0`', async () => {
    const { ctx, binding } = await bound(TWO, twoMemory);

    for (const at of ['1.acme.input.01', '1.acme.input.01.debounce', '1.acme.flag.01']) {
      expect(await get(ctx, at)).toEqual({ error: 'unreachable' });
    }
    binding.unbind();
  });

  it('[12 §9] ready, but no good scan yet: still `unreachable`', async () => {
    const { ctx, binding } = await bound(TWO, (tx) => {
      tx.unit(1).gone();
    });

    binding.markReady();
    await ctx.clock.advance(millis(2 * RATE));

    expect(await get(ctx, '1.acme.input.01')).toEqual({ error: 'unreachable' });
    expect(await get(ctx, '1.acme.flag.01')).toEqual({ error: 'unreachable' });
  });

  it('[12 §13] nothing is scanned before `markReady()`', async () => {
    const { ctx, tx } = await bound(TWO, twoMemory);

    await ctx.clock.advance(millis(10 * RATE));

    expect(tx.calls).toEqual([]);
  });

  it('[12 §9] blocks start `shortest rate ÷ n` apart and repeat at their rate', async () => {
    const def = definition(
      [flags(1, 0), flags(1, 1), flags(1, 2), flags(1, 3)],
      [0, 1, 2, 3].map((at) => block(`b${String(at)}`, 'coil', at, 1, at === 3 ? 'slow' : 'fast')),
    );
    const { ctx, tx, binding } = await bound(def, (t) => {
      t.unit(1, { coils: { 0: false, 1: false, 2: false, 3: false } });
    });
    const start = ctx.clock.now();

    binding.markReady();
    await ctx.clock.advance(millis(10 * RATE));

    const times = [0, 1, 2, 3].map((at) =>
      reads(tx)
        .filter((each) => each.address === at)
        .map((each) => each.at - start),
    );
    const [first = 0] = times[0] ?? [];
    expect(first).toBeLessThanOrEqual(RATE);
    expect(times.map(([at = -1]) => at - first)).toEqual([0, 250, 500, 750]);
    for (const [index, rate] of [1000, 1000, 1000, 3000].entries()) {
      const gaps = (times[index] ?? []).slice(1).map((at, i) => at - (times[index]?.[i] ?? 0));
      expect(gaps.length).toBeGreaterThan(1);
      expect(new Set(gaps)).toEqual(new Set([rate]));
    }
  });

  it('[12 §9] each block type uses its read method', async () => {
    const def = definition(
      [
        flags(1, 0),
        {
          kind: 'acme.input',
          count: 1,
          value: { discreteInput: { addr: 0 } },
          counter: INPUT.counter,
          debounce: reg(3),
        },
        {
          kind: 'acme.input',
          count: 1,
          value: INPUT.value,
          counter: INPUT.counter,
          debounce: reg(3),
        },
        {
          kind: 'acme.input',
          count: 1,
          value: { inputReg: { addr: 0, encoding: 'bool', bitOffset: 0 } },
          counter: { inputReg: { addr: 1, encoding: 'uint32' } },
          debounce: reg(3),
        },
      ],
      [
        block('c', 'coil', 0, 1),
        block('d', 'discreteInput', 0, 1),
        block('h', 'holdingReg', 0, 4),
        block('i', 'inputReg', 0, 3),
      ],
    );
    const { tx } = await scanned(def, (t) => {
      t.unit(1, {
        coils: { 0: true },
        discreteInputs: { 0: true },
        holdingRegisters: { 0: 1, 1: 0, 2: 0, 3: 0 },
        inputRegisters: { 0: 1, 1: 0, 2: 0 },
      });
    });

    expect(new Set(reads(tx).map((each) => each.method))).toEqual(
      new Set(['readCoils', 'readDiscreteInputs', 'readHoldingRegisters', 'readInputRegisters']),
    );
  });

  it('[12 §9] a slow read does not pile up scans', async () => {
    const def = definition([flags(1, 0)], [block('c', 'coil', 0, 1)]);
    const { ctx, tx, binding } = await bound(def, (t) => {
      t.unit(1, { coils: { 0: false } }).delay(3500);
    });

    binding.markReady();
    await ctx.clock.advance(millis(20 * RATE));

    expect(tx.maxInFlight).toBe(1);
    const at = reads(tx).map((each) => each.at);
    const gaps = at.slice(1).map((time, i) => time - (at[i] ?? 0));
    // Every run starts on a tick: none follows at once when a slow read ends (`skip`).
    expect(gaps.length).toBeGreaterThan(1);
    expect(gaps.filter((gap) => gap % RATE !== 0)).toEqual([]);
  });

  it('[12 §9] a failed scan: `polled.stale` true, `readAt` of the last good scan', async () => {
    const { ctx, tx } = await scanned(TWO, twoMemory);
    const good = await get(ctx, '1.acme.input.01');

    tx.unit(1).fail('timeout', { address: 1 });
    await nextScan(ctx);

    expect(good).toMatchObject({ polled: { stale: false } });
    // The same answer, `readAt` included, but stale.
    expect(JSON.stringify(await get(ctx, '1.acme.input.01'))).toBe(
      JSON.stringify(good).replace('"stale":false', '"stale":true'),
    );
  });
});

describe('a read that rejects', () => {
  const rejectOnce = (tx: FakeModbusTransport): void => {
    vi.spyOn(tx, 'readHoldingRegisters').mockRejectedValueOnce(new Error('engine fault'));
  };
  const logged = (ctx: Awaited<ReturnType<typeof bound>>['ctx']) =>
    ctx.log.entries.filter((entry) => entry.level === 'warn' || entry.level === 'error');

  it('[12 §9] on the first scan: logged, and the block is scanned again', async () => {
    const { ctx, tx, binding } = await bound(TWO, twoMemory);
    rejectOnce(tx);

    binding.markReady();
    await ctx.clock.advance(millis(3 * RATE));

    expect(await get(ctx, '1.acme.input.01')).toMatchObject({
      counter: 42,
      polled: { stale: false },
    });
    expect(logged(ctx)).not.toEqual([]);
  });

  it('[12 §9] after a good scan: the block is failed until a later tick reads it', async () => {
    const { ctx, tx } = await scanned(TWO, twoMemory);
    rejectOnce(tx);

    await nextScan(ctx);
    expect(await get(ctx, '1.acme.input.01')).toMatchObject({
      counter: 42,
      polled: { stale: true },
    });
    expect(logged(ctx)).not.toEqual([]);

    tx.unit(1).holdingRegisters.set(1, 43);
    await nextScan(ctx);
    expect(await get(ctx, '1.acme.input.01')).toMatchObject({
      counter: 43,
      polled: { stale: false },
    });
  });
});

describe('the life of a binding', () => {
  const ONE = definition([flags(1, 0)], [block('c', 'coil', 0, 1)]);
  const one = (tx: FakeModbusTransport): void => {
    tx.unit(1, { coils: { 0: false } });
  };

  it('[12 §13] a second `markReady()` starts no second loop', async () => {
    const { ctx, tx, binding } = await bound(ONE, one);

    binding.markReady();
    binding.markReady();
    await ctx.clock.advance(millis(5 * RATE));

    const at = reads(tx).map((each) => each.at);
    expect(at.length).toBeGreaterThan(1);
    expect(new Set(at).size).toBe(at.length);
  });

  it('[12 §13] after `unbind()`, `markReady()` scans nothing and `unbind()` again is harmless', async () => {
    const { ctx, tx, binding } = await bound(ONE, one);

    binding.unbind();

    expect(() => {
      binding.unbind();
      binding.markReady();
    }).not.toThrow();
    await ctx.clock.advance(millis(5 * RATE));
    expect(tx.calls).toEqual([]);
  });
});

describe('reachability', () => {
  it('[12 §9] devices are unreachable until the first good read; `typeInfo` never', async () => {
    const { ctx, binding } = await bound(TWO, twoMemory);

    expect(await unreachable(ctx)).toEqual(['1.acme.flag.01', '1.acme.input.01']);
    binding.markReady();
    await ctx.clock.advance(millis(2 * RATE));

    expect(await unreachable(ctx)).toEqual([]);
  });

  it('[12 §9] one failed block of an online unit lists none', async () => {
    const { ctx, tx } = await scanned(TWO, twoMemory);

    tx.unit(1).fail('illegal-data-address', { address: 1 });
    await nextScan(ctx);

    expect(await unreachable(ctx)).toEqual([]);
  });

  it('[12 §9] a unit `offline` lists all its devices', async () => {
    const { ctx, tx } = await scanned(TWO, twoMemory);
    const from = ctx.messaging.events.length;

    tx.unit(1).gone();
    await ctx.clock.advance(millis(12 * RATE));

    expect(tx.health(1).state).toBe('offline');
    expect(await unreachable(ctx)).toEqual(['1.acme.flag.01', '1.acme.input.01']);
    expect(emitted(ctx, '$unreachable', from)).not.toEqual([]);
  });

  it('[12 §9] a good read clears the list, before that block’s events', async () => {
    const { ctx, tx, binding } = await bound(TWO, twoMemory);
    binding.markReady();
    const from = ctx.messaging.events.length;
    await ctx.clock.advance(millis(2 * RATE));

    const tails = ctx.messaging.events.slice(from).map((event) => String(event.address));
    const cleared = tails.findIndex((each) => each.endsWith('$unreachable'));
    const value = tails.findIndex((each) => each.includes('1.acme.'));

    expect(tx.calls).not.toEqual([]);
    expect(cleared).toBeGreaterThanOrEqual(0);
    expect(value).toBeGreaterThan(cleared);
    expect(emitted(ctx, '$unreachable', from).at(-1)).toEqual([]);
  });
});

describe('a mode code without an option', () => {
  const warnings = (ctx: Awaited<ReturnType<typeof scanned>>['ctx']) =>
    ctx.log.entries.filter((entry) => entry.level === 'warn');

  it('[12 §9] `GET` is `unreachable`, only that device is listed, one warning', async () => {
    const { ctx } = await scanned(OUTPUTS, outputMemory(7));
    await nextScan(ctx);

    expect(await get(ctx, '1.acme.output.01')).toEqual({ error: 'unreachable' });
    expect(await get(ctx, '1.acme.output.02')).toEqual({ mode: 'bool', value: false });
    expect(await unreachable(ctx)).toEqual(['1.acme.output.01']);
    expect(warnings(ctx)).toHaveLength(1);
  });

  it('[12 §9] a scan emits no value of the device', async () => {
    const { ctx, tx } = await scanned(OUTPUTS, outputMemory(0));
    const from = ctx.messaging.events.length;

    tx.unit(1).holdingRegisters.set(2, 7);
    await nextScan(ctx);
    tx.unit(1).holdingRegisters.set(10, 5);
    await nextScan(ctx);

    expect(emitted(ctx, '1.acme.output.01', from)).toEqual([]);
  });

  it('[12 §9] a scan emits no value of a reading beside the bad mode either', async () => {
    const { device, channel, polled, Values } = createKit('device');
    const metered = device('acme.metered', {
      '@': channel(Values.union('mode', { bool: Values.struct({ value: Values.bool() }) }), {
        subscribe: true,
      }),
      meter: polled({ total: Values.uint16() }, { subscribe: true }),
    });
    const def = definition(
      [
        {
          kind: metered.kind,
          count: 1,
          value: { holdingReg: { addr: 0, encoding: 'bool', bitOffset: 0 } },
          mode: { ...reg(1), options: [{ code: 0, variant: 'bool' }] },
          meter: { total: reg(2) },
        },
      ],
      [block('io', 'holdingReg', 0, 3)],
    );
    const { ctx, tx } = await scanned(
      def,
      (t) => {
        t.unit(1, { holdingRegisters: { 0: 0, 1: 0, 2: 5 } });
      },
      (c) => {
        c.plugins.add('device', metered.kind, metered);
      },
    );
    const from = ctx.messaging.events.length;

    tx.unit(1).holdingRegisters.set(1, 7);
    tx.unit(1).holdingRegisters.set(2, 6);
    await nextScan(ctx);
    await setImmediate();

    expect(emitted(ctx, '1.acme.metered.01.meter', from)).toEqual([]);
  });

  it('[12 §9] a known code from a scan makes it reachable again', async () => {
    const { ctx, tx } = await scanned(OUTPUTS, outputMemory(7));

    tx.unit(1).holdingRegisters.set(2, 1);
    await nextScan(ctx);
    await setImmediate();

    expect(await unreachable(ctx)).toEqual([]);
    expect(await get(ctx, '1.acme.output.01')).toEqual({ mode: 'pwm', value: 0 });
  });

  it('[12 §9] a `SET` is written as always and makes it reachable again', async () => {
    const { ctx } = await scanned(OUTPUTS, outputMemory(7));

    const res = await request(ctx, 'SET', '1.acme.output.01', { mode: 'bool', value: true });

    expect(res.ok).toBe(true);
    expect(await unreachable(ctx)).toEqual([]);
  });
});
