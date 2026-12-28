import { setImmediate } from 'node:timers/promises';

import { createKit, millis, Values, type Value } from '@kapsle/module-sdk';
import { describe, expect, it, vi } from 'vitest';

import type { FakeModbusTransport } from '../testing/fake-modbus-transport.js';
import {
  block,
  definition,
  emitted,
  get,
  nextScan,
  RATE,
  request,
  scanned,
  unreachable,
  writes,
} from '../testing/hw-fixtures.js';
import type { ModbusExceptionKind } from '../modbus-exception-kind.js';

type World = Awaited<ReturnType<typeof scanned>>;

const reg = (addr: number) => ({ holdingReg: { addr, encoding: 'uint16' } });
const modeOf = (...options: readonly { code: number; variant: string; channels?: number[] }[]) => ({
  holdingReg: { addr: 10, encoding: 'uint16' },
  options,
});

/** Two channels of `acme.analog`: both modes drive register 0 (or 1), the mode is in 10 (or 11). */
const SHARED = definition(
  [
    {
      kind: 'acme.analog',
      count: 2,
      value: reg(0),
      mode: modeOf({ code: 0, variant: 'voltage' }, { code: 1, variant: 'current' }),
    },
  ],
  [block('values', 'holdingReg', 0, 2), block('modes', 'holdingReg', 10, 2)],
);

/** Both channels in `voltage`, with 2 and 3 on their outputs. */
const MEMORY = { holdingRegisters: { 0: 2, 1: 3, 10: 0, 11: 0 } };
const OLD = { mode: 'voltage', value: 2 };

const { device, channel, polled } = createKit('device');
const measured = Values.struct({ value: Values.uint16() });
const none = Values.struct({});

const AO = '1.acme.analog.01';
const AO_2 = '1.acme.analog.02';

const volts = (value: number) => ({ mode: 'voltage', value });
const amps = (value: number) => ({ mode: 'current', value });

const shared = () =>
  scanned(SHARED, (tx) => {
    tx.unit(1, MEMORY);
  });

/** `[address, value]` of every write from the call `from` on. */
function sent(tx: FakeModbusTransport, from: number): unknown[] {
  return writes(tx, from).map((call) => [
    call.address,
    'value' in call ? call.value : 'values' in call ? call.values : undefined,
  ]);
}

const set = (world: World, at: string, payload: Value) => request(world.ctx, 'SET', at, payload);

/** A `SET` that must succeed; answers its writes. */
async function written(world: World, at: string, payload: Value): Promise<unknown[]> {
  const from = world.tx.calls.length;
  const res = await set(world, at, payload);
  expect(res).toMatchObject({ ok: true });
  return sent(world.tx, from);
}

/** A `SET` that must fail; answers the kind of the error and its writes. */
async function failed(world: World, at: string, payload: Value) {
  const from = world.tx.calls.length;
  const res = await set(world, at, payload);
  return { kind: res.ok ? 'ok' : res.error.kind, sent: sent(world.tx, from) };
}

/** Fails the write of `value` to `address`, and no write of another value to it. */
function failWrite(
  tx: FakeModbusTransport,
  address: number,
  value: number,
  kind: 'timeout' | ModbusExceptionKind,
): void {
  const write = tx.writeSingleRegister.bind(tx);
  const spy = vi.spyOn(tx, 'writeSingleRegister').mockImplementation((req) => {
    if (req.address === address && req.value === value) {
      tx.unit(req.unitId).fail(kind, { address });
      spy.mockImplementation(write);
    }
    return write(req);
  });
}

describe('the order of the writes', () => {
  it('[12 §14] the same mode on a shared register: value, then mode', async () => {
    const world = await shared();

    expect(await written(world, AO, volts(5))).toEqual([
      [0, 5],
      [10, 0],
    ]);
  });

  it('[12 §14] a new mode on the register of the old one: 0, mode, value', async () => {
    const world = await shared();

    expect(await written(world, AO, amps(8))).toEqual([
      [0, 0],
      [10, 1],
      [0, 8],
    ]);
    expect(await get(world.ctx, AO)).toEqual(amps(8));
  });

  it('[12 §14] a mode that was not read yet: through 0', async () => {
    const world = await scanned(SHARED, (tx) => {
      // Without the mode registers, their block never succeeds.
      tx.unit(1, { holdingRegisters: { 0: 2, 1: 3 } });
    });
    world.tx.unit(1, { holdingRegisters: { 10: 0, 11: 0 } });

    expect(await written(world, AO, volts(5))).toEqual([
      [0, 0],
      [10, 0],
      [0, 5],
    ]);
  });

  it('[12 §14] a mode code without an option: through 0', async () => {
    const world = await scanned(SHARED, (tx) => {
      tx.unit(1, MEMORY).holdingRegisters.set(10, 7);
    });

    expect(await written(world, AO, amps(8))).toEqual([
      [0, 0],
      [10, 1],
      [0, 8],
    ]);
  });

  it('[12 §14] a mode not known, no other option of the channel on the register: value, then mode', async () => {
    const def = definition(
      [
        {
          kind: 'acme.analog',
          count: 2,
          value: reg(0),
          // Channel 1 has `voltage` only.
          mode: modeOf(
            { code: 0, variant: 'voltage' },
            { code: 1, variant: 'current', channels: [2] },
          ),
        },
      ],
      SHARED.blocks,
    );
    const world = await scanned(def, (tx) => {
      tx.unit(1, MEMORY).holdingRegisters.set(10, 7);
    });

    expect(await written(world, AO, volts(5))).toEqual([
      [0, 5],
      [10, 0],
    ]);
  });

  it('[12 §14] a mode not known, a new mode with a register of its own: value, then mode', async () => {
    const def = definition(
      [
        {
          kind: 'acme.output',
          count: 1,
          value: { coil: { addr: 0 } },
          mode: modeOf({ code: 0, variant: 'bool' }, { code: 1, variant: 'pwm' }),
          pwm: { value: reg(30) },
        },
      ],
      [block('c', 'coil', 0, 1), block('m', 'holdingReg', 10, 1), block('p', 'holdingReg', 30, 1)],
    );
    const world = await scanned(def, (tx) => {
      tx.unit(1, { coils: { 0: false }, holdingRegisters: { 10: 7, 30: 4000 } });
    });

    expect(await written(world, '1.acme.output.01', { mode: 'pwm', value: 1234 })).toEqual([
      [30, 1234],
      [10, 1],
    ]);
  });

  it('[12 §14] the mode write after the 0 fails: `timeout`, the output stays 0', async () => {
    const world = await shared();
    world.tx.unit(1).fail('illegal-data-value', { address: 10 });

    expect(await failed(world, AO, amps(8))).toEqual({
      kind: 'timeout',
      sent: [
        [0, 0],
        [10, 1],
      ],
    });
    expect(world.tx.unit(1).holdingRegisters.get(0)).toBe(0);
    expect(await get(world.ctx, AO)).toEqual(OLD);
  });

  it('[12 §14] the third write fails: `timeout`, nothing more is sent', async () => {
    const world = await shared();
    failWrite(world.tx, 0, 8, 'slave-device-busy');

    expect(await failed(world, AO, amps(8))).toEqual({
      kind: 'timeout',
      sent: [
        [0, 0],
        [10, 1],
        [0, 8],
      ],
    });
  });
});

describe('the old mode after a failed `SET`', () => {
  /** The cache says `voltage`; a `SET` in this mode answered `timeout` at its first write. */
  async function timedOut() {
    const world = await shared();
    world.tx.unit(1).fail('timeout', { address: 0 });
    expect(await failed(world, AO, volts(5))).toEqual({ kind: 'timeout', sent: [[0, 5]] });
    return world;
  }

  const throughZero = [
    [0, 0],
    [10, 0],
    [0, 6],
  ];
  const valueThenMode = [
    [0, 6],
    [10, 0],
  ];

  it('[12 §14] after a `timeout` of the first write, a `SET` of the cached mode goes through 0', async () => {
    const world = await timedOut();

    expect(await written(world, AO, volts(6))).toEqual(throughZero);
  });

  for (const [what, address, payload] of [
    ['the mode, in the same mode', 10, volts(5)],
    ['the mode after the 0', 10, amps(8)],
  ] as const) {
    it(`[12 §14] after a \`timeout\` of a later write (${what}), a \`SET\` goes through 0`, async () => {
      const world = await shared();
      world.tx.unit(1).fail('illegal-data-value', { address });
      expect((await failed(world, AO, payload)).kind).toBe('timeout');

      expect(await written(world, AO, volts(6))).toEqual(throughZero);
    });
  }

  it('[12 §14] while the mode is not known, `GET` answers from the cache', async () => {
    const world = await timedOut();

    expect(await get(world.ctx, AO)).toEqual(OLD);
  });

  it('[12 §14] a failed scan of the mode’s block does not make the mode known', async () => {
    const world = await timedOut();
    world.tx.unit(1).fail('slave-device-busy', { address: 10 });
    await nextScan(world.ctx);

    expect(await written(world, AO, volts(6))).toEqual(throughZero);
  });

  it('[12 §14] after a good scan of the mode’s block: value, then mode', async () => {
    const world = await timedOut();
    await nextScan(world.ctx);

    expect(await written(world, AO, volts(6))).toEqual(valueThenMode);
  });

  it('[12 §14] after a `SET` that succeeded: value, then mode', async () => {
    const world = await timedOut();
    expect((await set(world, AO, volts(5))).ok).toBe(true);

    expect(await written(world, AO, volts(6))).toEqual(valueThenMode);
  });

  for (const kind of ['slave-device-busy', 'unreachable'] as const) {
    for (const [what, payload] of [
      ['same mode', volts(5)],
      ['new mode', amps(8)],
    ] as const) {
      it(`[12 §14] the first write fails with \`${kind}\` (${what}): the old mode is still known`, async () => {
        const world = await shared();
        world.tx.unit(1).fail(kind, { address: 0 });
        expect((await failed(world, AO, payload)).sent).toHaveLength(1);

        expect(await written(world, AO, volts(6))).toEqual(valueThenMode);
      });
    }
  }
});

describe('two `SET`s at once', () => {
  /** Sends `payloads` together, to a unit that takes 100 ms for each answer. */
  async function together(world: World, ...sets: readonly (readonly [string, Value])[]) {
    world.tx.unit(1).delay(100);
    const from = world.tx.calls.length;
    const answers = sets.map(([at, payload]) => set(world, at, payload));
    await setImmediate();
    const atOnce = sent(world.tx, from);
    for (let step = 0; step < 20; step += 1) await world.ctx.clock.advance(millis(RATE / 10));
    const results = await Promise.all(answers);
    return { atOnce, sent: sent(world.tx, from), ok: results.map((res) => res.ok) };
  }

  it('[12 §14] all writes of one endpoint’s `SET` come before the next one’s, in order', async () => {
    const world = await shared();

    const result = await together(world, [AO, amps(8)], [AO, volts(5)], [AO, volts(6)]);

    expect(result.ok).toEqual([true, true, true]);
    expect(result.sent).toEqual([
      [0, 0],
      [10, 1],
      [0, 8],
      [0, 0],
      [10, 0],
      [0, 5],
      [0, 6],
      [10, 0],
    ]);
  });

  it('[12 §14] the second `SET` waits also when the first fails', async () => {
    const world = await shared();
    world.tx.unit(1).fail('illegal-data-value', { address: 10 });

    const result = await together(world, [AO, amps(8)], [AO, amps(9)]);

    expect(result.ok).toEqual([false, true]);
    expect(result.sent).toEqual([
      [0, 0],
      [10, 1],
      [0, 0],
      [10, 1],
      [0, 9],
    ]);
  });

  it('[12 §14] the second `SET` goes by the mode the first left', async () => {
    const world = await shared();

    const result = await together(world, [AO, amps(8)], [AO, amps(9)]);

    expect(result.sent).toEqual([
      [0, 0],
      [10, 1],
      [0, 8],
      [0, 9],
      [10, 1],
    ]);
  });

  it('[12 §14] `SET`s of two channels do not wait for each other', async () => {
    const world = await shared();

    const result = await together(world, [AO, volts(5)], [AO_2, volts(6)]);

    expect(result.atOnce).toEqual([
      [0, 5],
      [1, 6],
    ]);
    expect(result.ok).toEqual([true, true]);
  });
});

/** An output whose `resistance` mode only measures (12 §11.1). */
const ao = device('acme.ao', {
  '@': channel(Values.union('mode', { voltage: measured, resistance: measured }), {
    subscribe: true,
    set: Values.union('mode', { voltage: measured, resistance: none }),
  }),
});

/** An input whose mode is set by a `channel` beside it. */
const ai = device('acme.ai', {
  '@': polled(
    { value: Values.union('mode', { off: none, voltage: measured, current: measured }) },
    { subscribe: true },
  ),
  inputMode: channel(Values.union('mode', { off: none, voltage: none, current: none })),
});

/** Binds one channel of a union over `mode` with these variants, the mode in register 10. */
async function moded(
  variants: Parameters<typeof Values.union>[1],
  value: Readonly<Record<string, Value>>,
  memory: Readonly<Record<number, number>>,
): Promise<World> {
  const type = device('acme.moded', { '@': channel(Values.union('mode', variants)) });
  const mode = modeOf({ code: 0, variant: 'voltage' }, { code: 1, variant: 'current' });
  const def = definition(
    [{ kind: type.kind, count: 1, mode, ...value }],
    [block('values', 'holdingReg', 0, 2), block('modes', 'holdingReg', 10, 3)],
  );
  return scanned(
    def,
    (tx) => {
      tx.unit(1, { holdingRegisters: { 0: 0, 1: 0, 11: 0, 12: 0, ...memory } });
    },
    (ctx) => {
      ctx.plugins.add('device', type.kind, type);
    },
  );
}

const MODED = '1.acme.moded.01';

describe('a shared register under nested values', () => {
  const inStruct = () =>
    moded(
      { voltage: Values.struct({ out: measured }), current: measured },
      { out: { value: reg(0) }, value: reg(0) },
      { 0: 2, 10: 0 },
    );

  it('[12 §7] a new value inside a struct, on the old mode’s register: 0, mode, value', async () => {
    const world = await inStruct();
    await written(world, MODED, amps(3));

    expect(await written(world, MODED, { mode: 'voltage', out: { value: 8 } })).toEqual([
      [0, 0],
      [10, 0],
      [0, 8],
    ]);
  });

  it('[12 §7] an old value inside a struct, on the new mode’s register: 0, mode, value', async () => {
    const world = await inStruct();

    expect(await written(world, MODED, amps(8))).toEqual([
      [0, 0],
      [10, 1],
      [0, 8],
    ]);
  });

  for (const [span, code] of [
    ['low', 0],
    ['high', 1],
  ] as const) {
    it(`[12 §7] a union inside a union (span ${span}): the value once after the modes, never 0 last`, async () => {
      const spans = Values.union('span', { low: measured, high: measured });
      const world = await moded(
        { voltage: Values.struct({ range: spans }), current: measured },
        {
          range: {
            span: {
              holdingReg: { addr: 12, encoding: 'uint16' },
              options: [
                { code: 0, variant: 'low' },
                { code: 1, variant: 'high' },
              ],
            },
            value: reg(0),
          },
          value: reg(0),
        },
        { 0: 2, 10: 1 },
      );

      const sends = await written(world, MODED, { mode: 'voltage', range: { span, value: 8 } });

      expect(sends).toHaveLength(4);
      expect(sends[0]).toEqual([0, 0]);
      // The design gives no order between the two mode registers.
      expect(sends.slice(1, -1)).toEqual(
        expect.arrayContaining([
          [10, 0],
          [12, code],
        ]),
      );
      expect(sends.at(-1)).toEqual([0, 8]);
    });
  }
});

describe('a new mode on a part of the old one’s registers', () => {
  /** `voltage` is a float32 at 0–1, `current` a uint16 at 1. */
  const partial = (code: number) =>
    moded(
      { voltage: Values.struct({ value: Values.float32() }), current: measured },
      {
        value: { holdingReg: { addr: 0, encoding: 'float32' } },
        current: { value: reg(1) },
      },
      { 10: code },
    );
  // 8 as float32, the low word first (38 §3.4).
  const EIGHT = [0x0000, 0x4100];

  it('[12 §7] one register of the old mode’s two-register value: through 0', async () => {
    const world = await partial(0);

    expect(await written(world, MODED, amps(8))).toEqual([
      [1, 0],
      [10, 1],
      [1, 8],
    ]);
  });

  it('[12 §7] a two-register value over the old mode’s register: through 0', async () => {
    const world = await partial(1);

    expect(await written(world, MODED, volts(8))).toEqual([
      [0, [0, 0]],
      [10, 0],
      [0, EIGHT],
    ]);
  });
});

describe('a new mode on a register the old one reaches through a nested mode', () => {
  const on = Values.struct({ value: Values.bool() });

  /** `voltage` holds the mode `span`, `current` is a value on register `addr`. */
  const nested = (
    range: Readonly<Record<string, Value>>,
    span: Parameters<typeof Values.union>[1],
    addr: number,
  ) =>
    moded(
      { voltage: Values.struct({ range: Values.union('span', span) }), current: measured },
      { range, value: reg(addr) },
      { 10: 0 },
    );

  /** `low` is bit 0 of register 1, `high` is register 0. */
  const DERIVED_SPAN = {
    span: { zero: 'low', nonZero: 'high' },
    value: { holdingReg: { addr: 1, encoding: 'bool', bitOffset: 0 } },
    high: { value: reg(0) },
  };

  for (const [variant, addr] of [
    ['nonZero', 0],
    ['zero', 1],
  ] as const) {
    it(`[12 §7] a register of the \`${variant}\` variant of a derived mode: 0, mode, value`, async () => {
      const world = await nested(DERIVED_SPAN, { low: on, high: measured }, addr);

      expect(await written(world, MODED, amps(8))).toEqual([
        [addr, 0],
        [10, 1],
        [addr, 8],
      ]);
    });
  }

  it('[12 §7] a register of a union inside the old mode: 0, mode, value', async () => {
    const span = {
      holdingReg: { addr: 12, encoding: 'uint16' },
      options: [
        { code: 0, variant: 'low' },
        { code: 1, variant: 'high' },
      ],
    };
    const world = await nested({ span, value: reg(0) }, { low: measured, high: measured }, 0);

    expect(await written(world, MODED, amps(8))).toEqual([
      [0, 0],
      [10, 1],
      [0, 8],
    ]);
  });
});

describe('two modes on bits of one register', () => {
  const bit = (bitOffset: number) => ({ holdingReg: { addr: 0, encoding: 'bool', bitOffset } });
  const on = Values.struct({ value: Values.bool() });

  /** The writes of a `SET` of `current`, with `voltage` on bit 0 and `current` on `bitOffset`. */
  async function switched(bitOffset: number) {
    const world = await moded(
      { voltage: on, current: on },
      { value: bit(0), current: { value: bit(bitOffset) } },
      { 0: 1, 10: 0 },
    );
    const from = world.tx.calls.length;
    expect((await set(world, MODED, { mode: 'current', value: true })).ok).toBe(true);
    return writes(world.tx, from);
  }

  it('[12 §7] a new mode on a bit of its own: value, then mode', async () => {
    expect(await switched(1)).toMatchObject([
      { method: 'updateRegister', address: 0, mask: 2, value: 2 },
      { address: 10, value: 1 },
    ]);
  });

  it('[12 §7] a new mode on the bit of the old one: `false`, mode, value', async () => {
    expect(await switched(0)).toMatchObject([
      { method: 'updateRegister', address: 0, mask: 1, value: 0 },
      { address: 10, value: 1 },
      { method: 'updateRegister', address: 0, mask: 1, value: 1 },
    ]);
  });
});

describe('a set type with no value for a variant', () => {
  it('[12 §11.1] the `SET` writes the mode only; `GET` answers the measured value', async () => {
    const def = definition(
      [
        {
          kind: ao.kind,
          count: 1,
          value: reg(0),
          mode: modeOf({ code: 0, variant: 'voltage' }, { code: 1, variant: 'resistance' }),
        },
      ],
      [block('values', 'holdingReg', 0, 1), block('modes', 'holdingReg', 10, 1)],
    );
    const world = await scanned(
      def,
      (tx) => {
        tx.unit(1, { holdingRegisters: { 0: 2, 10: 0 } });
      },
      (ctx) => {
        ctx.plugins.add('device', ao.kind, ao);
      },
    );

    expect(await written(world, '1.acme.ao.01', { mode: 'resistance' })).toEqual([[10, 1]]);
    expect(await get(world.ctx, '1.acme.ao.01')).toEqual({ mode: 'resistance', value: 2 });
  });
});

describe('a `channel` on the mode register of a `reading`', () => {
  const mode = modeOf(
    { code: 0, variant: 'off' },
    { code: 1, variant: 'voltage' },
    { code: 2, variant: 'current', channels: [2] },
  );
  const DEF = definition(
    [{ kind: ai.kind, count: 2, value: { mode, value: reg(0) }, inputMode: { mode } }],
    [block('values', 'holdingReg', 0, 2), block('modes', 'holdingReg', 10, 2)],
  );
  const AI = '1.acme.ai.01';
  const MODE = `${AI}.inputMode`;

  const input = (code = 0) =>
    scanned(
      DEF,
      (tx) => {
        tx.unit(1, { holdingRegisters: { 0: 4, 1: 5, 10: code, 11: 0 } });
      },
      (ctx) => {
        ctx.plugins.add('device', ai.kind, ai);
      },
    );

  it('[12 §11.1] a `SET` writes the mode register only; the reading emits once, at once', async () => {
    const world = await input();
    await setImmediate();
    const from = world.ctx.messaging.events.length;
    const calls = world.tx.calls.length;

    expect(await written(world, MODE, { mode: 'voltage' })).toEqual([[10, 1]]);
    await setImmediate();

    const after = { value: { mode: 'voltage', value: 4 } };
    expect(await get(world.ctx, MODE)).toEqual({ mode: 'voltage' });
    expect(await get(world.ctx, AI)).toMatchObject(after);
    expect(emitted(world.ctx, AI, from)).toMatchObject([after]);
    // Before the next scan: the `SET` made the only call.
    expect(world.tx.calls).toHaveLength(calls + 1);
    await nextScan(world.ctx);
    expect(emitted(world.ctx, AI, from)).toHaveLength(1);
  });

  it('[12 §11.1] a mode the channel excludes: `bad-payload`, nothing sent', async () => {
    const world = await input();

    expect(await failed(world, MODE, { mode: 'current' })).toEqual({
      kind: 'bad-payload',
      sent: [],
    });
  });

  it('[12 §11.1] with a code without an option the `SET` works; the device is reachable again', async () => {
    const world = await input(7);
    expect(await unreachable(world.ctx)).toEqual([AI]);

    expect(await written(world, MODE, { mode: 'voltage' })).toEqual([[10, 1]]);

    expect(await unreachable(world.ctx)).toEqual([]);
  });
});

describe('a `fixed` mode, written', () => {
  const OUT = '1.acme.output.01';
  const fixed = () =>
    scanned(
      definition(
        [{ kind: 'acme.output', count: 1, mode: { fixed: 'pwm' }, value: reg(30) }],
        [block('pwm', 'holdingReg', 30, 1)],
      ),
      (tx) => {
        tx.unit(1, { holdingRegisters: { 30: 4000 } });
      },
    );

  it('[12 §14] a `SET` writes the value only', async () => {
    const world = await fixed();

    expect(await written(world, OUT, { mode: 'pwm', value: 5 })).toEqual([[30, 5]]);
    expect(await get(world.ctx, OUT)).toEqual({ mode: 'pwm', value: 5 });
  });

  it('[12 §14] a `SET` of another mode: `bad-payload`, nothing sent', async () => {
    const world = await fixed();

    expect(await failed(world, OUT, { mode: 'bool', value: true })).toEqual({
      kind: 'bad-payload',
      sent: [],
    });
  });

  it('[12 §11.1] in `inputMode`: `GET` answers it, a `SET` of it sends nothing', async () => {
    const mode = { fixed: 'voltage' };
    const world = await scanned(
      definition(
        [{ kind: ai.kind, count: 1, value: { mode, value: reg(0) }, inputMode: { mode } }],
        [block('values', 'holdingReg', 0, 1)],
      ),
      (tx) => {
        tx.unit(1, { holdingRegisters: { 0: 4 } });
      },
      (ctx) => {
        ctx.plugins.add('device', ai.kind, ai);
      },
    );
    const at = '1.acme.ai.01.inputMode';

    expect(await get(world.ctx, at)).toEqual({ mode: 'voltage' });
    expect(await written(world, at, { mode: 'voltage' })).toEqual([]);
    expect(await failed(world, at, { mode: 'current' })).toEqual({
      kind: 'bad-payload',
      sent: [],
    });
  });

  /** `voltage` has a `fixed` span, both modes on register 0, the mode in 10. */
  const inVariant = (code: number) =>
    moded(
      {
        voltage: Values.struct({
          range: Values.union('span', { low: measured, high: measured }),
        }),
        current: measured,
      },
      { range: { span: { fixed: 'low' }, value: reg(0) }, value: reg(0) },
      { 0: 2, 10: code },
    );
  const low = { mode: 'voltage', range: { span: 'low', value: 8 } };

  it('[12 §7] inside a union variant, to it on a shared register: 0, mode, value', async () => {
    const world = await inVariant(1);

    expect(await written(world, MODED, low)).toEqual([
      [0, 0],
      [10, 0],
      [0, 8],
    ]);
  });

  it('[12 §7] inside a union variant, from it on a shared register: 0, mode, value', async () => {
    const world = await inVariant(0);

    expect(await written(world, MODED, amps(8))).toEqual([
      [0, 0],
      [10, 1],
      [0, 8],
    ]);
  });
});

describe('a derived mode, written', () => {
  const OUT = '1.acme.output.01';
  const on = { mode: 'bool', value: true };
  const off = { mode: 'bool', value: false };
  const pwm = (value: number) => ({ mode: 'pwm', value });

  /** `bool` is coil 0; `pwm`, and the number that decides, is register 16. */
  const featureOf = (kind: string) => ({
    kind,
    count: 1,
    mode: { zero: 'bool', nonZero: 'pwm' },
    value: { coil: { addr: 0 } },
    pwm: { value: reg(16) },
  });
  const BLOCKS = [block('coil', 'coil', 0, 1), block('duty', 'holdingReg', 16, 1)];
  const DERIVED = definition([featureOf('acme.output')], BLOCKS);

  const derived = (coil: boolean, duty: number) =>
    scanned(DERIVED, (tx) => {
      tx.unit(1, { coils: { 0: coil }, holdingRegisters: { 16: duty } });
    });

  it('[12 §14] `zero` to `nonZero`: the old register off, then the new one', async () => {
    const world = await derived(true, 0);

    expect(await written(world, OUT, pwm(2400))).toEqual([
      [0, false],
      [16, 2400],
    ]);
  });

  it('[12 §14] `nonZero` to `zero`: the number 0, then the new one', async () => {
    const world = await derived(false, 2400);

    expect(await written(world, OUT, on)).toEqual([
      [16, 0],
      [0, true],
    ]);
  });

  it('[12 §14] the same mode writes its own register only: `zero`', async () => {
    const world = await derived(false, 0);

    expect(await written(world, OUT, on)).toEqual([[0, true]]);
  });

  it('[12 §14] the same mode writes its own register only: `nonZero`', async () => {
    const world = await derived(false, 2400);

    expect(await written(world, OUT, pwm(100))).toEqual([[16, 100]]);
  });

  for (const [what, memory] of [
    ['not the number', { coils: { 0: false } }],
    ['not the other register', { holdingRegisters: { 16: 100 } }],
  ] as const) {
    it(`[12 §14] a mode not known (${what} read yet): both are written`, async () => {
      // A block without its register never succeeds.
      const world = await scanned(DERIVED, (tx) => {
        tx.unit(1, memory);
      });
      world.tx.unit(1, { coils: { 0: false }, holdingRegisters: { 16: 100 } });

      expect(await written(world, OUT, pwm(5))).toEqual([
        [0, false],
        [16, 5],
      ]);
    });
  }

  it('[12 §7] coil on and duty 2400: `SET` `pwm` 0 writes coil 0, then 16 = 0', async () => {
    const world = await derived(true, 2400);
    expect(await get(world.ctx, OUT)).toEqual(pwm(2400));

    expect(await written(world, OUT, pwm(0))).toEqual([
      [0, false],
      [16, 0],
    ]);
  });

  it('[12 §14] both registers on, the mode `GET` answers: both are written', async () => {
    const world = await derived(true, 2400);

    expect(await written(world, OUT, pwm(100))).toEqual([
      [0, false],
      [16, 100],
    ]);
  });

  it('[12 §14] both registers on, the other mode: both are written', async () => {
    const world = await derived(true, 2400);

    expect(await written(world, OUT, off)).toEqual([
      [16, 0],
      [0, false],
    ]);
  });

  /** A change of the mode, with the address of its second write and the body before it. */
  const CHANGES = [
    {
      what: 'to `nonZero`',
      coil: true,
      duty: 0,
      payload: pwm(2400),
      second: 16,
      before: on,
      sends: [
        [0, false],
        [16, 2400],
      ],
    },
    {
      what: 'to `zero`',
      coil: false,
      duty: 2400,
      payload: on,
      second: 0,
      before: pwm(2400),
      sends: [
        [16, 0],
        [0, true],
      ],
    },
  ] as const;

  for (const { what, coil, duty, payload, second, before, sends } of CHANGES) {
    for (const kind of ['timeout', 'slave-device-busy'] as const) {
      it(`[12 §14] ${what}, the second write fails with \`${kind}\`: \`timeout\``, async () => {
        const world = await derived(coil, duty);
        world.tx.unit(1).fail(kind, { address: second });

        expect(await failed(world, OUT, payload)).toEqual({ kind: 'timeout', sent: sends });
        // The cache is not patched.
        expect(await get(world.ctx, OUT)).toEqual(before);
      });
    }
  }

  for (const [kind, answer] of [
    ['timeout', 'timeout'],
    ['unreachable', 'unreachable'],
    ['slave-device-busy', 'bad-payload'],
  ] as const) {
    it(`[12 §7] the first write fails with \`${kind}\`: \`${answer}\`, no second`, async () => {
      const world = await derived(true, 0);
      world.tx.unit(1).fail(kind, { address: 0 });

      expect(await failed(world, OUT, pwm(2400))).toEqual({ kind: answer, sent: [[0, false]] });
      expect(await get(world.ctx, OUT)).toEqual(on);
    });
  }

  /** The cache says `bool`, off; a `SET` of `pwm` answered `timeout` at the write of `address`. */
  async function timedOut(address = 0) {
    const world = await derived(false, 0);
    world.tx.unit(1).fail('timeout', { address });
    expect((await failed(world, OUT, pwm(2400))).kind).toBe('timeout');
    return world;
  }

  const both = [
    [16, 0],
    [0, true],
  ];

  for (const [which, address] of [
    ['first', 0],
    ['second', 16],
  ] as const) {
    it(`[12 §7] after a \`timeout\` of the ${which} write, the cached mode writes both`, async () => {
      const world = await timedOut(address);

      expect(await written(world, OUT, on)).toEqual(both);
    });
  }

  it('[12 §7] a failed scan of the number’s block keeps the mode not known', async () => {
    const world = await timedOut();
    world.tx.unit(1).fail('slave-device-busy', { address: 16 });
    await nextScan(world.ctx);

    expect(await written(world, OUT, on)).toEqual(both);
  });

  it('[12 §7] after a good scan of the number’s block the mode is known', async () => {
    const world = await timedOut();
    await nextScan(world.ctx);

    expect(await written(world, OUT, on)).toEqual([[0, true]]);
  });

  it('[12 §7] after a `SET` that succeeded the mode is known', async () => {
    const world = await timedOut();
    await written(world, OUT, off);

    expect(await written(world, OUT, on)).toEqual([[0, true]]);
  });

  for (const kind of ['slave-device-busy', 'unreachable'] as const) {
    it(`[12 §7] the first write fails with \`${kind}\`: the mode is still known`, async () => {
      const world = await derived(false, 0);
      world.tx.unit(1).fail(kind, { address: 0 });
      expect((await failed(world, OUT, pwm(2400))).sent).toEqual([[0, false]]);

      expect(await written(world, OUT, on)).toEqual([[0, true]]);
    });
  }

  it('[12 §14] after a `SET`, `GET` and the event have the new mode at once', async () => {
    const world = await derived(true, 0);
    await setImmediate();
    const from = world.ctx.messaging.events.length;

    await written(world, OUT, pwm(2400));
    await setImmediate();
    const calls = world.tx.calls.length;

    expect(await get(world.ctx, OUT)).toEqual(pwm(2400));
    expect(emitted(world.ctx, OUT, from)).toEqual([pwm(2400)]);
    // Before the next scan.
    expect(world.tx.calls).toHaveLength(calls);
  });

  it('[12 §14] a `SET` of `nonZero` with 0 reads back as `zero`, off', async () => {
    const world = await derived(false, 2400);

    await written(world, OUT, pwm(0));

    expect(await get(world.ctx, OUT)).toEqual(off);
    await nextScan(world.ctx);
    expect(await get(world.ctx, OUT)).toEqual(off);
  });

  it('[12 §7] a `bool` on a register bit, not read yet: off with `false`, then the number', async () => {
    const bit = { holdingReg: { addr: 1, encoding: 'bool', bitOffset: 0 } };
    const def = definition(
      [{ ...featureOf('acme.output'), value: bit }],
      [block('bit', 'holdingReg', 1, 1), block('duty', 'holdingReg', 16, 1)],
    );
    // Without register 1, its block never succeeds.
    const world = await scanned(def, (tx) => {
      tx.unit(1, { holdingRegisters: { 16: 0 } });
    });
    world.tx.unit(1, { holdingRegisters: { 1: 1 } });
    const from = world.tx.calls.length;

    expect(await set(world, OUT, pwm(2400))).toMatchObject({ ok: true });
    expect(writes(world.tx, from)).toMatchObject([
      { method: 'updateRegister', address: 1, mask: 1, value: 0 },
      { address: 16, value: 2400 },
    ]);
    expect(world.tx.unit(1).holdingRegisters.get(1)).toBe(0);
  });

  it('[12 §7] a variant the node does not have: `bad-payload`, nothing sent', async () => {
    const type = device('acme.triple', {
      '@': channel(
        Values.union('mode', {
          bool: Values.struct({ value: Values.bool() }),
          pwm: measured,
          blink: measured,
        }),
      ),
    });
    const world = await scanned(
      definition([featureOf(type.kind)], BLOCKS),
      (tx) => {
        tx.unit(1, { coils: { 0: false }, holdingRegisters: { 16: 0 } });
      },
      (ctx) => {
        ctx.plugins.add('device', type.kind, type);
      },
    );

    expect(await failed(world, '1.acme.triple.01', { mode: 'blink', value: 1 })).toEqual({
      kind: 'bad-payload',
      sent: [],
    });
  });

  it('[12 §7] two `SET`s of one endpoint: the second goes by the mode the first left', async () => {
    const world = await derived(true, 0);
    world.tx.unit(1).delay(100);
    const from = world.tx.calls.length;

    const answers = [set(world, OUT, pwm(2400)), set(world, OUT, on)];
    for (let step = 0; step < 20; step += 1) await world.ctx.clock.advance(millis(RATE / 10));

    expect((await Promise.all(answers)).map((res) => res.ok)).toEqual([true, true]);
    expect(sent(world.tx, from)).toEqual([
      [0, false],
      [16, 2400],
      [16, 0],
      [0, true],
    ]);
  });
});
