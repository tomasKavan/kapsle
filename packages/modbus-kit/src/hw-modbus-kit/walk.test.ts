import { setImmediate } from 'node:timers/promises';

import type { ResolvedDefinition } from '@kapsle/hw-definitions';
import { createKit, Values, type Value, type ValueType } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import {
  block,
  boot,
  bound,
  definition,
  emitted,
  get,
  load,
  nextScan,
  RATES,
  request,
  scanned,
  unreachable,
  writes,
} from '../testing/hw-fixtures.js';
import type { ModbusExceptionKind } from '../modbus-exception-kind.js';
import type { ModbusKindBinder } from './modbus-kind-binder.js';

const reg = (addr: number) => ({ holdingReg: { addr, encoding: 'uint16' } });
const flagReg = (addr: number, bitOffset: number) => ({
  holdingReg: { addr, encoding: 'bool', bitOffset },
});
const { device, channel, optional, polled } = createKit('device');

const NESTED = definition(
  [{ kind: 'acme.nested', count: 1, a: reg(10), b: { c: reg(11), d: reg(12) } }],
  [block('io', 'holdingReg', 10, 3)],
);

const OUTPUT = definition(
  [
    {
      kind: 'acme.output',
      count: 1,
      value: { coil: { addr: 0 }, holdingReg: { addr: 1, encoding: 'bool', bitOffset: 0 } },
      mode: {
        holdingReg: { addr: 2, encoding: 'uint16' },
        options: [
          { code: 0, variant: 'bool' },
          { code: 1, variant: 'pwm' },
        ],
      },
      pwm: { value: reg(30) },
    },
  ],
  [block('io', 'holdingReg', 0, 3), block('pwm', 'holdingReg', 30, 1)],
);

/** `acme.output` in mode `bool`, on; its duty register holds 4000. */
const outputMemory = { coils: { 0: true }, holdingRegisters: { 0: 0, 1: 1, 2: 0, 30: 4000 } };

const scanOutput = (mode = 0) =>
  scanned(OUTPUT, (tx) => {
    tx.unit(1, outputMemory).holdingRegisters.set(2, mode);
  });

/** The kind and detail of a refused `SET`. */
async function refused(
  world: Awaited<ReturnType<typeof scanned>>,
  at: string,
  payload: Value,
): Promise<{ kind: string; detail?: string | undefined }> {
  const res = await request(world.ctx, 'SET', at, payload);
  if (res.ok) throw new Error(`SET ${at} answered ${JSON.stringify(res.body)}`);
  return res.error;
}

const PWM = { mode: 'pwm', value: 1234 };

describe('the schema walk', () => {
  it('[12 §7] a struct with a nested struct decodes and encodes', async () => {
    const { ctx, tx } = await scanned(NESTED, (t) => {
      t.unit(1, { holdingRegisters: { 10: 1, 11: 2, 12: 3 } });
    });

    expect(await get(ctx, '1.acme.nested.01')).toEqual({ a: 1, b: { c: 2, d: 3 } });
    const res = await request(ctx, 'SET', '1.acme.nested.01', { a: 7, b: { c: 8, d: 9 } });

    expect(res).toMatchObject({ ok: true, body: { a: 7, b: { c: 8, d: 9 } } });
    const memory = tx.unit(1).holdingRegisters;
    expect([memory.get(10), memory.get(11), memory.get(12)]).toEqual([7, 8, 9]);
  });

  it('[12 §7] a union takes its variant from the live `mode` register, both ways', async () => {
    const bool = await scanOutput(0);
    const pwm = await scanOutput(1);

    expect(await get(bool.ctx, '1.acme.output.01')).toEqual({ mode: 'bool', value: true });
    expect(await get(pwm.ctx, '1.acme.output.01')).toEqual({ mode: 'pwm', value: 4000 });

    await request(bool.ctx, 'SET', '1.acme.output.01', PWM);
    expect(bool.tx.unit(1).holdingRegisters.get(30)).toBe(1234);
    expect(bool.tx.unit(1).holdingRegisters.get(2)).toBe(1);

    await request(pwm.ctx, 'SET', '1.acme.output.01', { mode: 'bool', value: false });
    expect(pwm.tx.unit(1).coils.get(0)).toBe(false);
    expect(pwm.tx.unit(1).holdingRegisters.get(2)).toBe(0);
  });

  it('[12 §7] a field path of another variant is never fabricated', async () => {
    const { ctx, tx } = await scanOutput(0);

    // `toEqual`: nothing of `pwm` beside `value`, although register 30 holds 4000.
    expect(await get(ctx, '1.acme.output.01')).toEqual({ mode: 'bool', value: true });
    const from = tx.calls.length;
    await request(ctx, 'SET', '1.acme.output.01', { mode: 'bool', value: false });

    expect(writes(tx, from).map(({ address }) => address)).not.toContain(30);
  });
});

describe('polled', () => {
  const INPUT = definition(
    [
      {
        kind: 'acme.input',
        count: 1,
        value: flagReg(0, 0),
        counter: { holdingReg: { addr: 1, encoding: 'uint32' } },
        debounce: reg(3),
      },
    ],
    [block('io', 'holdingReg', 0, 4)],
  );

  it('[12 §5] a `polled()` reading needs no `polled` key and answers `{ readAt, stale }`', async () => {
    const { ctx } = await scanned(INPUT, (tx) => {
      tx.unit(1, { holdingRegisters: { 0: 1, 1: 42, 2: 0, 3: 5 } });
    });

    const body = await get(ctx, '1.acme.input.01');

    expect(body).toMatchObject({ value: true, counter: 42, polled: { stale: false } });
    expect(body).toHaveProperty('polled.readAt');
  });

  const stamp = Values.struct({ readAt: Values.timestamp(), stale: Values.bool() });
  const node = {
    type: 'value',
    read: {
      space: 'holdingReg',
      addr: 0,
      encoding: 'uint16',
      scale: 1,
      integer: true,
      blockId: 'io',
    },
  } as const;

  /** Written by hand: `hw-definitions` cannot resolve a `polled` member of a channel. */
  const handResolved = (kind: string): ResolvedDefinition => ({
    ...definition([], [block('io', 'holdingReg', 0, 1)]),
    features: [
      {
        kind,
        channels: [{ nn: 1, fields: { '@': { type: 'struct', members: { value: node } } } }],
      },
    ],
  });

  const CASES = [
    [
      'on a channel `schema`',
      device('acme.bad', {
        '@': channel(Values.struct({ value: Values.uint16(), polled: stamp })),
      }),
    ],
    [
      'on a `setSchema`',
      device('acme.bad', {
        '@': channel(Values.struct({ value: Values.uint16() }), {
          set: Values.struct({ value: Values.uint16(), polled: stamp }),
        }),
      }),
    ],
  ] as const;

  for (const [where, type] of CASES) {
    it(`[12 §3] a \`polled\` member ${where} is fatal at bind, before \`attach()\``, async () => {
      const { ctx, hw } = await boot();
      ctx.plugins.add('device', type.kind, type);
      // The kit learns the types here.
      await hw.resolveDefinition(
        definition([{ kind: type.kind, count: 1, value: reg(0) }], handResolved(type.kind).blocks),
      );
      hw.bindTypeInfo(1, definition([], []), { en: 'Unit 1' });

      // Before `attach()`: the call itself throws. The kit has no `reportFatal` of its own.
      expect(() =>
        hw.bindDefinition(1, handResolved(type.kind), RATES, { en: 'Unit 1' }),
      ).toThrow();
    });
  }

  const plain = Values.struct({ value: Values.uint16() });
  const stamped = Values.struct({ value: Values.uint16(), polled: stamp });
  const NESTINGS: readonly (readonly [string, (inner: typeof plain) => ValueType<unknown>])[] = [
    ['a union variant', (inner) => Values.union('mode', { one: inner })],
    ['an array', (inner) => Values.struct({ value: Values.array(inner) })],
    ['a record', (inner) => Values.struct({ value: Values.record(inner) })],
  ];

  for (const [where, wrap] of NESTINGS) {
    it(`[12 §3] a \`polled\` member inside ${where} of a channel is fatal at bind`, async () => {
      const attempt = async (inner: typeof plain) => {
        const type = device('acme.bad', { '@': channel(wrap(inner)) });
        const { ctx, hw } = await boot();
        ctx.plugins.add('device', type.kind, type);
        await hw.resolveDefinition(
          definition([{ kind: type.kind, count: 1 }], handResolved(type.kind).blocks),
        );
        hw.bindTypeInfo(1, definition([], []), { en: 'Unit 1' });
        return () => hw.bindDefinition(1, handResolved(type.kind), RATES, { en: 'Unit 1' });
      };

      // The control: the same shape without `polled` binds.
      expect(await attempt(plain)).not.toThrow();
      expect(await attempt(stamped)).toThrow();
    });
  }

  it('[12 §3] a reading may have it: `polled()` is not fatal', async () => {
    const type = device('acme.bad', { '@': polled({ value: Values.uint16() }) });
    const { ctx, hw } = await boot();
    ctx.plugins.add('device', type.kind, type);
    await hw.resolveDefinition(
      definition([{ kind: type.kind, count: 1, value: reg(0) }], handResolved(type.kind).blocks),
    );
    hw.bindTypeInfo(1, definition([], []), { en: 'Unit 1' });

    expect(() =>
      hw.bindDefinition(1, handResolved(type.kind), RATES, { en: 'Unit 1' }),
    ).not.toThrow();
    expect(ctx.fatal).toEqual([]);
  });
});

/** `readAt` and `stale` of the reading at `at`. */
async function polledOf(ctx: Awaited<ReturnType<typeof scanned>>['ctx'], at: string) {
  const body = await get(ctx, at);
  const value: unknown =
    typeof body === 'object' && body !== null && 'polled' in body && body.polled;
  if (typeof value !== 'object' || value === null || !('readAt' in value && 'stale' in value)) {
    throw new Error(`no \`polled\`: ${JSON.stringify(body)}`);
  }
  return { readAt: Number(value.readAt), stale: value.stale === true };
}

/** The registers of one reading in several blocks. */
describe('`polled` of a reading on several blocks', () => {
  const measured = Values.struct({ value: Values.uint16() });
  const meter = device('acme.meter', {
    '@': polled({
      value: Values.union('mode', { off: Values.struct({}), voltage: measured, other: measured }),
    }),
  });
  const METER = definition(
    [
      {
        kind: meter.kind,
        count: 1,
        value: {
          mode: {
            holdingReg: { addr: 10, encoding: 'uint16' },
            options: [
              { code: 0, variant: 'off' },
              { code: 1, variant: 'voltage' },
              { code: 2, variant: 'other' },
            ],
          },
          value: reg(0),
          other: { value: reg(20) },
        },
      },
    ],
    [
      block('mode', 'holdingReg', 10, 1),
      block('value', 'holdingReg', 0, 1),
      block('other', 'holdingReg', 20, 1),
    ],
  );
  const pair = device('acme.pair', {
    '@': polled({ value: Values.uint16(), total: Values.uint16() }),
  });
  const PAIR = definition(
    [{ kind: pair.kind, count: 1, value: reg(0), total: reg(10) }],
    [block('total', 'holdingReg', 10, 1, 'slow'), block('value', 'holdingReg', 0, 1)],
  );

  const scan = (def: typeof METER, memory: Readonly<Record<number, number>>) =>
    scanned(
      def,
      (tx) => {
        tx.unit(1, { holdingRegisters: memory });
      },
      (ctx) => {
        ctx.plugins.add('device', meter.kind, meter);
        ctx.plugins.add('device', pair.kind, pair);
      },
    );

  /** Scanned, then some scans with the block of `address` refused. */
  async function failing(
    def: typeof METER,
    at: string,
    address: number,
    memory: Readonly<Record<number, number>>,
  ) {
    const world = await scan(def, memory);
    const before = await polledOf(world.ctx, at);
    // An exception is an answer, so the unit stays online.
    world.tx.unit(1).fail('slave-device-busy', { address, times: 100 });
    for (let i = 0; i < 6; i += 1) await nextScan(world.ctx);
    return { before, after: await polledOf(world.ctx, at) };
  }

  const meterFails = (mode: number, address: number) =>
    failing(METER, '1.acme.meter.01', address, { 0: 3, 10: mode, 20: 4 });

  it('[12 §7] the block of a union’s value fails: stale, `readAt` of the value', async () => {
    const { before, after } = await meterFails(1, 0);

    expect(after).toEqual({ readAt: before.readAt, stale: true });
  });

  it('[12 §7] the block of a union’s mode fails: stale, `readAt` goes on with the value', async () => {
    const { before, after } = await meterFails(1, 10);

    expect(after.stale).toBe(true);
    expect(after.readAt).toBeGreaterThan(before.readAt);
  });

  it('[12 §7] a failed block that only another variant reads: not stale', async () => {
    const { after } = await meterFails(1, 20);

    expect(after.stale).toBe(false);
  });

  it('[12 §7] a variant without a value: `readAt` of the mode, the value’s block aside', async () => {
    const { before, after } = await meterFails(0, 0);

    expect(after.stale).toBe(false);
    expect(after.readAt).toBeGreaterThan(before.readAt);
  });

  it('[12 §7] two values: `readAt` is the first one’s, the second in a slower block', async () => {
    const { ctx, tx } = await scan(PAIR, { 0: 3, 10: 9 });
    const from = tx.calls.length;

    // The slow block is read every third time; `readAt` moves with each read of the fast one.
    const seen: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      await nextScan(ctx);
      const { readAt, stale } = await polledOf(ctx, '1.acme.pair.01');
      expect(stale).toBe(false);
      seen.push(readAt);
    }

    expect(new Set(seen).size).toBe(4);
    expect(tx.calls.slice(from).filter(({ address }) => address === 10).length).toBeLessThan(4);
  });

  it('[12 §7] two values: the block of the second fails: stale, `readAt` of the first', async () => {
    const { before, after } = await failing(PAIR, '1.acme.pair.01', 10, { 0: 3, 10: 9 });

    expect(after.stale).toBe(true);
    expect(after.readAt).toBeGreaterThan(before.readAt);
  });
});

describe('writes', () => {
  it('[12 §7] a write prefers the coil: the register is never touched', async () => {
    const { ctx, tx } = await scanOutput(0);
    const from = tx.calls.length;

    await request(ctx, 'SET', '1.acme.output.01', { mode: 'bool', value: false });

    expect(writes(tx, from)).toContainEqual(
      expect.objectContaining({ method: 'writeSingleCoil', address: 0, value: false }),
    );
    expect(writes(tx, from).map(({ address }) => address)).not.toContain(1);
    expect(tx.unit(1).holdingRegisters.get(1)).toBe(1);
  });

  it('[12 §7] a bool in a register without a coil uses `updateRegister`; other bits stay', async () => {
    const def = definition(
      [{ kind: 'acme.flag', count: 1, value: flagReg(5, 2) }],
      [block('io', 'holdingReg', 5, 1)],
    );
    const { ctx, tx } = await scanned(def, (t) => {
      t.unit(1, { holdingRegisters: { 5: 0b1001 } });
    });
    const from = tx.calls.length;

    await request(ctx, 'SET', '1.acme.flag.01', true);
    expect(tx.unit(1).holdingRegisters.get(5)).toBe(0b1101);
    await request(ctx, 'SET', '1.acme.flag.01', false);
    expect(tx.unit(1).holdingRegisters.get(5)).toBe(0b1001);

    expect(writes(tx, from)).toEqual([
      expect.objectContaining({ method: 'updateRegister', address: 5, mask: 0b100 }),
      expect.objectContaining({ method: 'updateRegister', address: 5, mask: 0b100 }),
    ]);
  });

  it('[12 §7] contiguous struct registers: exactly one `writeMultipleRegisters`', async () => {
    const { ctx, tx } = await scanned(NESTED, (t) => {
      t.unit(1, { holdingRegisters: { 10: 1, 11: 2, 12: 3 } });
    });
    const from = tx.calls.length;

    await request(ctx, 'SET', '1.acme.nested.01', { a: 7, b: { c: 8, d: 9 } });

    expect(writes(tx, from)).toEqual([
      expect.objectContaining({
        method: 'writeMultipleRegisters',
        address: 10,
        values: [7, 8, 9],
      }),
    ]);
  });

  it('[12 §7] the value is written before the mode', async () => {
    const { ctx, tx } = await scanOutput(0);
    const from = tx.calls.length;

    await request(ctx, 'SET', '1.acme.output.01', PWM);

    expect(writes(tx, from).map(({ address }) => address)).toEqual([30, 2]);
  });

  it('[12 §7] a mode excluded by `options[].channels`: `bad-payload`, nothing on the wire', async () => {
    const def = definition(
      [
        {
          kind: 'acme.analog',
          count: 2,
          value: reg(0),
          mode: {
            holdingReg: { addr: 10, encoding: 'uint16' },
            options: [
              { code: 0, variant: 'voltage' },
              { code: 1, variant: 'current', channels: [2] },
            ],
          },
        },
      ],
      [block('values', 'holdingReg', 0, 2), block('modes', 'holdingReg', 10, 2)],
    );
    const world = await scanned(def, (t) => {
      t.unit(1, { holdingRegisters: { 0: 1, 1: 2, 10: 0, 11: 0 } });
    });
    const from = world.tx.calls.length;

    const error = await refused(world, '1.acme.analog.01', { mode: 'current', value: 8000 });

    expect(error.kind).toBe('bad-payload');
    expect(writes(world.tx, from)).toEqual([]);
    const allowed = await request(world.ctx, 'SET', '1.acme.analog.02', {
      mode: 'current',
      value: 8000,
    });
    expect(allowed.ok).toBe(true);
  });

  it('[12 §9] a successful `SET` is read back before the next scan', async () => {
    const { ctx, tx } = await scanOutput(0);

    await request(ctx, 'SET', '1.acme.output.01', PWM);
    const from = tx.calls.length;

    expect(await get(ctx, '1.acme.output.01')).toEqual(PWM);
    expect(tx.calls.slice(from)).toEqual([]);
  });
});

describe('a refused payload', () => {
  const FLAG = definition(
    [{ kind: 'acme.flag', count: 1, value: { coil: { addr: 0 } } }],
    [block('c', 'coil', 0, 1)],
  );
  const BIT = definition(
    [{ kind: 'acme.flag', count: 1, value: flagReg(5, 2) }],
    [block('io', 'holdingReg', 5, 1)],
  );
  /** `b.d` goes on the wire times ten, so it has less room than its schema. */
  const SCALED = definition(
    [
      {
        kind: 'acme.nested',
        count: 1,
        a: reg(10),
        b: { c: reg(11), d: { ...reg(12), scale: 0.1 } },
      },
    ],
    [block('io', 'holdingReg', 10, 3)],
  );
  const memory = { coils: { 0: false }, holdingRegisters: { 5: 0, 10: 1, 11: 2, 12: 3 } };

  const CASES = [
    ['a struct that is no object', NESTED, '1.acme.nested.01', 5],
    ['a register that is no number', NESTED, '1.acme.nested.01', { a: 'x', b: { c: 1, d: 1 } }],
    ['a coil that is no bool', FLAG, '1.acme.flag.01', 1],
    ['a bit that is no bool', BIT, '1.acme.flag.01', 1],
    [
      'a value outside the encoding’s range',
      SCALED,
      '1.acme.nested.01',
      { a: 7, b: { c: 8, d: 60000 } },
    ],
  ] as const;

  for (const [what, def, at, payload] of CASES) {
    it(`[12 §7] ${what}: \`bad-payload\`, nothing on the wire`, async () => {
      const world = await scanned(def, (tx) => {
        tx.unit(1, memory);
      });
      const from = world.tx.calls.length;

      const error = await refused(world, at, payload);

      expect(error.kind).toBe('bad-payload');
      expect(writes(world.tx, from)).toEqual([]);
    });
  }

  it('[12 §7] a member the payload leaves out is not written', async () => {
    const type = device('acme.sparse', {
      '@': channel(Values.struct({ a: Values.uint16(), b: Values.optional(Values.uint16()) })),
    });
    const def = definition(
      [{ kind: type.kind, count: 1, a: reg(10), b: reg(11) }],
      [block('io', 'holdingReg', 10, 2)],
    );
    const { ctx, tx } = await scanned(
      def,
      (t) => {
        t.unit(1, { holdingRegisters: { 10: 1, 11: 2 } });
      },
      (c) => {
        c.plugins.add('device', type.kind, type);
      },
    );
    const from = tx.calls.length;

    const res = await request(ctx, 'SET', '1.acme.sparse.01', { a: 7 });

    expect(res.ok).toBe(true);
    expect(writes(tx, from).map(({ address }) => address)).toEqual([10]);
    expect(tx.unit(1).holdingRegisters.get(11)).toBe(2);
  });
});

describe('a `SET` without a scanned value', () => {
  it('[12 §13] before `markReady()`: `unreachable`, nothing on the wire', async () => {
    const world = await bound(OUTPUT, (tx) => {
      tx.unit(1, outputMemory);
    });

    const error = await refused(world, '1.acme.output.01', PWM);

    expect(error.kind).toBe('unreachable');
    expect(world.tx.calls).toEqual([]);
  });

  it('[12 §9] before the first good scan it is written; no value is made up', async () => {
    const { ctx, tx } = await scanned(OUTPUT, (t) => {
      // Without register 0, block `io` never succeeds.
      t.unit(1, { coils: { 0: true }, holdingRegisters: { 1: 1, 2: 0, 30: 4000 } });
    });

    const res = await request(ctx, 'SET', '1.acme.output.01', PWM);

    expect(res.ok).toBe(true);
    expect(tx.unit(1).holdingRegisters.get(30)).toBe(1234);
    expect(tx.unit(1).holdingRegisters.get(2)).toBe(1);
    expect(await get(ctx, '1.acme.output.01')).toEqual({ error: 'unreachable' });
  });
});

describe('fields without a handler', () => {
  const two = device('acme.two', {
    '@': channel(Values.struct({ on: Values.bool() })),
    extra: optional(channel(Values.uint16())),
  });
  const TWO_FIELDS = definition(
    [{ kind: two.kind, count: 1, on: { coil: { addr: 0 } } }],
    [block('c', 'coil', 0, 1)],
  );
  const COMMAND = definition(
    [{ kind: 'acme.command', count: 1, reset: { coil: { addr: 9 } } }],
    [],
  );
  const addTwo = (c: Awaited<ReturnType<typeof boot>>['ctx']) => {
    c.plugins.add('device', two.kind, two);
  };
  const fieldsOf = (kit: Awaited<ReturnType<typeof boot>>['kit']) =>
    Object.keys(kit.list().find((each) => each.tail === '1.acme.two.01')?.fields ?? {});

  it('[12 §7] an `optional()` field left out of the definition is not bound', async () => {
    const { ctx, kit } = await scanned(
      TWO_FIELDS,
      (tx) => {
        tx.unit(1, { coils: { 0: false } });
      },
      addTwo,
    );

    expect(fieldsOf(kit)).toEqual(['@']);
    expect((await request(ctx, 'GET', '1.acme.two.01.extra')).ok).toBe(false);
  });

  it('[12 §8] a binder handler for a field the definition leaves out binds nothing', async () => {
    const binder: ModbusKindBinder<typeof two.fields> = {
      kind: two.kind,
      bind: () => ({
        '@': { onGet: () => ({ on: true }), onSet: (value: { on: boolean }) => value },
        extra: { onGet: () => 1, onSet: (value: number) => value },
      }),
    };

    const { kit } = await bound(
      TWO_FIELDS,
      () => undefined,
      (c) => {
        addTwo(c);
        c.plugins.add('modbus-binder', binder.kind, binder);
      },
    );

    expect(fieldsOf(kit)).toEqual(['@']);
  });

  it('[12 §8] a `method` with no binder gets no handler from the walk: fatal at bind', async () => {
    const { hw } = await boot();
    const resolved = await load(hw, COMMAND);
    hw.bindTypeInfo(1, COMMAND, { en: 'Unit 1' });

    expect(() => hw.bindDefinition(1, resolved, RATES, { en: 'Unit 1' })).toThrow();
  });
});

describe('a failed write', () => {
  const before = { mode: 'bool', value: true };

  /** `SET` of `PWM`, which writes register 30 and then 2, with the write of `at` failing. */
  async function failing(kind: 'timeout' | 'unreachable' | ModbusExceptionKind, at: number) {
    const world = await scanOutput(0);
    const from = world.tx.calls.length;
    world.tx.unit(1).fail(kind, { address: at });
    const error = await refused(world, '1.acme.output.01', PWM);
    return { ...world, error, sent: writes(world.tx, from).map(({ address }) => address) };
  }

  it('[12 §7] a later write fails after an earlier success: `timeout`', async () => {
    const { error, sent } = await failing('illegal-data-value', 2);

    expect(sent).toEqual([30, 2]);
    expect(error.kind).toBe('timeout');
    expect(error.detail).toContain('illegal-data-value');
  });

  for (const kind of [
    'timeout',
    'gateway-target-device-failed-to-respond',
    'acknowledge',
  ] as const) {
    it(`[12 §7] \`${kind}\`: the \`SET\` answers \`timeout\``, async () => {
      const { error } = await failing(kind, 30);

      expect(error.kind).toBe('timeout');
    });
  }

  for (const kind of ['unreachable', 'gateway-path-unavailable'] as const) {
    it(`[12 §7] \`${kind}\`: the \`SET\` answers \`unreachable\``, async () => {
      const { error } = await failing(kind, 30);

      expect(error.kind).toBe('unreachable');
    });
  }

  for (const kind of [
    'illegal-function',
    'illegal-data-address',
    'illegal-data-value',
    'slave-device-failure',
    'slave-device-busy',
    'negative-acknowledge',
    'memory-parity-error',
    'unknown-exception',
  ] as const) {
    it(`[12 §7] the exception \`${kind}\`: the \`SET\` answers \`bad-payload\``, async () => {
      const { error } = await failing(kind, 30);

      expect(error.kind).toBe('bad-payload');
    });
  }

  it('[12 §7] `detail` names the exception; the cache keeps the old value', async () => {
    const { ctx, error } = await failing('slave-device-busy', 30);

    expect(error.detail).toContain('slave-device-busy');
    expect(await get(ctx, '1.acme.output.01')).toEqual(before);
  });

  it('[12 §7] the first write fails: the second is not sent', async () => {
    const { sent } = await failing('timeout', 30);

    expect(sent).toEqual([30]);
  });
});

/** A union over `mode` as the value of a polled reading. */
const sensed = device('acme.sensed', {
  '@': polled(
    {
      value: Values.union('mode', {
        bool: Values.struct({ value: Values.bool() }),
        pwm: Values.struct({ value: Values.uint16() }),
      }),
    },
    { subscribe: true },
  ),
});
const SENSED = '1.acme.sensed.01';

/** `sensed` over `value`, scanned; the unit has `memory`. */
const sense = (
  value: Value,
  blocks: Parameters<typeof definition>[1],
  memory: Parameters<Awaited<ReturnType<typeof boot>>['tx']['unit']>[1],
) =>
  scanned(
    definition([{ kind: sensed.kind, count: 1, value }], blocks),
    (tx) => {
      tx.unit(1, memory);
    },
    (ctx) => {
      ctx.plugins.add('device', sensed.kind, sensed);
    },
  );

describe('a `fixed` mode, read', () => {
  it('[12 §14] `GET` answers the variant of `fixed`; no mode register is read', async () => {
    const def = definition(
      [{ kind: 'acme.output', count: 1, mode: { fixed: 'pwm' }, value: reg(30) }],
      [block('pwm', 'holdingReg', 30, 1)],
    );
    const { ctx, tx } = await scanned(def, (t) => {
      t.unit(1, { holdingRegisters: { 30: 4000 } });
    });

    expect(await get(ctx, '1.acme.output.01')).toEqual({ mode: 'pwm', value: 4000 });
    expect(await unreachable(ctx)).toEqual([]);
    expect(new Set(tx.calls.map(({ address }) => address))).toEqual(new Set([30]));
  });

  it('[12 §7] in a reading, the value and `polled` come from its members only', async () => {
    const { ctx, tx } = await sense(
      { mode: { fixed: 'pwm' }, value: reg(0) },
      [block('value', 'holdingReg', 0, 1)],
      { holdingRegisters: { 0: 3 } },
    );
    await setImmediate();
    expect(await get(ctx, SENSED)).toMatchObject({
      value: { mode: 'pwm', value: 3 },
      polled: { stale: false },
    });
    const from = ctx.messaging.events.length;

    tx.unit(1).holdingRegisters.set(0, 4);
    await nextScan(ctx);
    await setImmediate();

    expect(emitted(ctx, SENSED, from)).toMatchObject([{ value: { mode: 'pwm', value: 4 } }]);
    const before = await polledOf(ctx, SENSED);
    tx.unit(1).fail('slave-device-busy', { address: 0, times: 100 });
    await nextScan(ctx);
    expect(await polledOf(ctx, SENSED)).toEqual({ readAt: before.readAt, stale: true });
  });

  it('[12 §9] a union inside a `fixed` variant, a code without an option: unreachable', async () => {
    const measured = Values.struct({ value: Values.uint16() });
    const type = device('acme.ranged', {
      '@': channel(
        Values.union('mode', {
          voltage: Values.struct({
            range: Values.union('span', { low: measured, high: measured }),
          }),
          current: measured,
        }),
        { subscribe: true },
      ),
    });
    const span = {
      holdingReg: { addr: 12, encoding: 'uint16' },
      options: [
        { code: 0, variant: 'low' },
        { code: 1, variant: 'high' },
      ],
    };
    const def = definition(
      [{ kind: type.kind, count: 1, mode: { fixed: 'voltage' }, range: { span, value: reg(0) } }],
      [block('value', 'holdingReg', 0, 1), block('span', 'holdingReg', 12, 1)],
    );
    const at = '1.acme.ranged.01';

    const { ctx } = await scanned(
      def,
      (tx) => {
        tx.unit(1, { holdingRegisters: { 0: 2, 12: 7 } });
      },
      (c) => {
        c.plugins.add('device', type.kind, type);
      },
    );
    await setImmediate();

    expect(await get(ctx, at)).toEqual({ error: 'unreachable' });
    expect(await unreachable(ctx)).toEqual([at]);
    expect(emitted(ctx, at)).toEqual([]);
  });
});

/** `acme.output` with a derived mode: the number in register 16 decides, `bool` is coil 0. */
const DERIVED_BLOCKS = [block('coil', 'coil', 0, 1), block('duty', 'holdingReg', 16, 1)];
const DERIVED_VALUE = {
  mode: { zero: 'bool', nonZero: 'pwm' },
  value: { coil: { addr: 0 } },
  pwm: { value: reg(16) },
};

describe('a derived mode, read', () => {
  const OUT = '1.acme.output.01';
  const derived = (coil: boolean, duty?: number) =>
    scanned(
      definition([{ kind: 'acme.output', count: 1, ...DERIVED_VALUE }], DERIVED_BLOCKS),
      (tx) => {
        tx.unit(1, {
          coils: { 0: coil },
          // Without the register, its block never succeeds.
          ...(duty === undefined ? {} : { holdingRegisters: { 16: duty } }),
        });
      },
    );

  it.each([
    [true, 0, { mode: 'bool', value: true }],
    [false, 0, { mode: 'bool', value: false }],
    [false, 1, { mode: 'pwm', value: 1 }],
    [true, 2400, { mode: 'pwm', value: 2400 }],
  ])('[12 §14] coil %s, number %d: `zero` for 0, else `nonZero`', async (coil, duty, body) => {
    const { ctx } = await derived(coil, duty);

    expect(await get(ctx, OUT)).toEqual(body);
  });

  it('[12 §14] until the number is read: `unreachable`, no event of the value', async () => {
    const { ctx, tx } = await derived(true);
    await setImmediate();

    expect(await get(ctx, OUT)).toEqual({ error: 'unreachable' });
    expect(emitted(ctx, OUT)).toEqual([]);

    tx.unit(1, { holdingRegisters: { 16: 0 } });
    await nextScan(ctx);
    await setImmediate();
    expect(emitted(ctx, OUT)).toEqual([{ mode: 'bool', value: true }]);
  });

  it('[12 §9] a scan that changes only the number’s block emits the new mode', async () => {
    const { ctx, tx } = await derived(true, 0);
    await setImmediate();
    const from = ctx.messaging.events.length;

    tx.unit(1).holdingRegisters.set(16, 2400);
    await nextScan(ctx);
    await setImmediate();
    tx.unit(1).holdingRegisters.set(16, 0);
    await nextScan(ctx);
    await setImmediate();

    expect(emitted(ctx, OUT, from)).toEqual([
      { mode: 'pwm', value: 2400 },
      { mode: 'bool', value: true },
    ]);
  });

  /** A derived reading, scanned, then the block of `address` refused. */
  async function failing(duty: number, address: number) {
    const { ctx, tx } = await sense(DERIVED_VALUE, DERIVED_BLOCKS, {
      coils: { 0: true },
      holdingRegisters: { 16: duty },
    });
    const before = await polledOf(ctx, SENSED);
    tx.unit(1).fail('slave-device-busy', { address, times: 100 });
    for (let i = 0; i < 3; i += 1) await nextScan(ctx);
    return { before, after: await polledOf(ctx, SENSED) };
  }

  it('[12 §7] `zero`, the number’s block fails: stale, `readAt` goes on with the member', async () => {
    const { before, after } = await failing(0, 16);

    expect(after.stale).toBe(true);
    expect(after.readAt).toBeGreaterThan(before.readAt);
  });

  it('[12 §7] `nonZero`, the number’s block fails: stale, `readAt` of the number', async () => {
    const { before, after } = await failing(2400, 16);

    expect(after).toEqual({ readAt: before.readAt, stale: true });
  });

  it('[12 §7] `nonZero`, the block of `zero`’s member fails: not stale', async () => {
    const { after } = await failing(2400, 0);

    expect(after.stale).toBe(false);
  });
});
