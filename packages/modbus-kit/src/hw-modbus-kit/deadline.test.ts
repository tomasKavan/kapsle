import { defaultRequestTimeout, millis, type Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { block, definition, request, scanned, writes } from '../testing/hw-fixtures.js';

const reg = (addr: number) => ({ holdingReg: { addr, encoding: 'uint16' } });

/** A `SET` with the deadline of a consumer, on a unit that answers each request after `delay` ms. */
async function late(
  { ctx, tx }: Awaited<ReturnType<typeof scanned>>,
  at: string,
  payload: Value,
  delay: number,
) {
  tx.unit(1).delay(delay);
  const answer = request(ctx, 'SET', at, payload);
  // Long enough for two writes to land, were it not for the deadline.
  await ctx.clock.advance(millis(3 * delay));
  return answer;
}

describe('the deadline of a `SET`', () => {
  const CASES = [
    [
      'writeSingleCoil',
      definition(
        [{ kind: 'acme.flag', count: 1, value: { coil: { addr: 0 } } }],
        [block('c', 'coil', 0, 1)],
      ),
      '1.acme.flag.01',
      true,
    ],
    [
      'updateRegister',
      definition(
        [
          {
            kind: 'acme.flag',
            count: 1,
            value: { holdingReg: { addr: 5, encoding: 'bool', bitOffset: 2 } },
          },
        ],
        [block('io', 'holdingReg', 5, 1)],
      ),
      '1.acme.flag.01',
      true,
    ],
    [
      'writeSingleRegister',
      definition(
        [{ kind: 'acme.options', count: 1, prescaler: reg(10), cycle: reg(11) }],
        [block('io', 'holdingReg', 10, 2)],
      ),
      '1.acme.options.01.prescaler',
      7,
    ],
    [
      'writeMultipleRegisters',
      definition(
        [{ kind: 'acme.nested', count: 1, a: reg(10), b: { c: reg(11), d: reg(12) } }],
        [block('io', 'holdingReg', 10, 3)],
      ),
      '1.acme.nested.01',
      { a: 7, b: { c: 8, d: 9 } },
    ],
  ] as const;

  for (const [method, def, at, payload] of CASES) {
    it(`[12 §7] \`${method}\` ends at the caller's deadline, memory untouched`, async () => {
      const world = await scanned(def, (tx) => {
        tx.unit(1, { coils: { 0: false }, holdingRegisters: { 5: 0, 10: 1, 11: 2, 12: 3 } });
      });
      const unit = world.tx.unit(1);
      const memory = () => [[...unit.coils], [...unit.holdingRegisters]];
      const before = memory();
      const from = world.tx.calls.length;

      const res = await late(world, at, payload, defaultRequestTimeout + 1000);

      expect(writes(world.tx, from).map((each) => each.method)).toEqual([method]);
      expect(memory()).toEqual(before);
      // The caller's own wait ends at the same instant as the write.
      expect(res.ok ? 'ok' : res.error.kind).toMatch(/^(timeout|deadline-exceeded)$/);
    });
  }

  it('[12 §7] a later write of the same `SET` has only the time that is left', async () => {
    const def = definition(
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
          pwm: { value: reg(30) },
        },
      ],
      [
        block('coil', 'coil', 0, 1),
        block('mode', 'holdingReg', 2, 1),
        block('pwm', 'holdingReg', 30, 1),
      ],
    );
    const world = await scanned(def, (tx) => {
      tx.unit(1, { coils: { 0: false }, holdingRegisters: { 2: 0, 30: 4000 } });
    });

    // Register 30 lands after 0.6 of the deadline; the mode would land after 1.2.
    const delay = 0.6 * defaultRequestTimeout;
    await late(world, '1.acme.output.01', { mode: 'pwm', value: 1234 }, delay);

    const memory = world.tx.unit(1).holdingRegisters;
    expect(memory.get(30)).toBe(1234);
    expect(memory.get(2)).toBe(0);
  });
});
