import type { ResolvedDefinition } from '@kapsle/hw-definitions';
import { channel, createKit, polled, Values, type Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import {
  block,
  boot,
  definition,
  get,
  RATES,
  request,
  scanned,
  writes,
} from '../testing/hw-fixtures.js';
import type { ModbusExceptionKind } from '../modbus-exception-kind.js';

const reg = (addr: number) => ({ holdingReg: { addr, encoding: 'uint16' } });
const flagReg = (addr: number, bitOffset: number) => ({
  holdingReg: { addr, encoding: 'bool', bitOffset },
});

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

  const { device } = createKit('device');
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
