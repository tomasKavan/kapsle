import { deadlineFrom, millis } from '@kapsle/module-sdk';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { startModbusEngine } from '../harness/modbus-kit.js';

const config = makeConfig({
  id: 'modbus-transport',
  title: 'the Modbus engine over a simulated line',
  description: 'Correlation over many transactions, and each fault of the line (11 §5, §9)',
});

/** More than three turns of the 16-bit transaction id. */
const TRANSACTIONS = 200_000;
const REGISTERS = 100;

const TIMEOUT = { ok: false, kind: 'timeout' };

/** The engine and units 1 and 2, each with register 0. */
async function setup(kind: 'tcp' | 'serial', timeoutMs = 200) {
  const engine = await startModbusEngine(kind, { timeoutMs, probeMs: 100 });
  onTestFinished(() => engine.close());
  const { sim, transport, clock } = engine;
  sim.addUnit(1, { holdingRegisters: { 0: 10 } });
  sim.addUnit(2, { holdingRegisters: { 0: 20 } });
  const read = (unitId = 1, budget?: number) =>
    transport.readHoldingRegisters({
      unitId,
      address: 0,
      count: 1,
      ...(budget !== undefined && { deadline: deadlineFrom(clock, millis(budget)) }),
    });
  return { sim, transport, clock, read };
}

e2e(config, (test) => {
  for (const kind of ['tcp', 'serial'] as const) {
    test(
      `[basics/03 §1.2.2] ${kind}: ${String(TRANSACTIONS)} transactions, each reply matches its request`,
      { timeout: 300_000 },
      async () => {
        // The pauses between RTU frames have their own Tier 1 test.
        // A long timeout: a busy runner must not fail one of so many requests.
        const engine = await startModbusEngine(kind, { timeoutMs: 2000 }, { skipPauses: true });
        onTestFinished(() => engine.close());
        const memory = Object.fromEntries(
          Array.from({ length: REGISTERS }, (_, address) => [address, 1000 + address]),
        );
        engine.sim.addUnit(1, { holdingRegisters: memory });
        const wrong: string[] = [];

        for (let i = 0; i < TRANSACTIONS && wrong.length === 0; i += 1) {
          const address = i % REGISTERS;
          const outcome = await engine.transport.readHoldingRegisters({
            unitId: 1,
            address,
            count: 1,
          });
          if (!outcome.ok || outcome.result[0] !== 1000 + address) {
            wrong.push(`transaction ${String(i)}: ${JSON.stringify(outcome)}`);
          }
        }

        expect(wrong).toEqual([]);
        expect(engine.sim.requests).toHaveLength(TRANSACTIONS);
      },
    );
  }

  test('[01 §7] tcp: an old reply that arrives in the wait of the next request is rejected', async () => {
    const { sim, transport, read } = await setup('tcp', 2000);
    sim.unit(1).fault('late-response', { ms: 300 });
    expect(await read(1, 100)).toMatchObject(TIMEOUT);
    await transport.writeSingleRegister({ unitId: 1, address: 0, value: 11 });

    // The same request again. Its own reply comes after the old one.
    sim.unit(1).fault('late-response', { ms: 600 });

    expect(await read()).toEqual({ ok: true, result: [11] });
  });

  test('[01 §7] serial: an old reply is not the answer of the same request again', async () => {
    const { sim, transport, read } = await setup('serial', 2000);
    sim.unit(1).fault('late-response', { ms: 300 });
    expect(await read(1, 100)).toMatchObject(TIMEOUT);
    // The old reply lands while this one waits, so it is in before the next request.
    sim.unit(2).fault('late-response', { ms: 600 });
    expect(await read(2)).toEqual({ ok: true, result: [20] });
    await transport.writeSingleRegister({ unitId: 1, address: 0, value: 11 });

    expect(await read()).toEqual({ ok: true, result: [11] });
  });

  for (const kind of ['tcp', 'serial'] as const) {
    test(`[01 §7] ${kind}: fault exception is a domain-error`, async () => {
      const { sim, read } = await setup(kind);
      sim.unit(1).fault('exception', { code: 6 });

      expect(await read()).toMatchObject({
        ok: false,
        kind: 'domain-error',
        domainErrorKind: 'slave-device-busy',
        info: { code: 6 },
      });
    });

    test(`[01 §7] ${kind}: fault timeout is a timeout, the other unit unaffected`, async () => {
      const { sim, transport, read } = await setup(kind);
      sim.unit(1).fault('timeout');

      expect(await read()).toMatchObject(TIMEOUT);

      expect(await read(2)).toEqual({ ok: true, result: [20] });
      expect(transport.health(1).state).toBe('degraded');
      expect(transport.health(2).state).toBe('online');
    });

    test(`[01 §7] ${kind}: fault late-response is a timeout`, async () => {
      const { sim, read } = await setup(kind);
      sim.unit(1).fault('late-response', { ms: 600 });

      expect(await read()).toMatchObject(TIMEOUT);
    });

    const faults =
      kind === 'serial'
        ? (['truncated', 'bad-crc', 'wrong-unit', 'garbage'] as const)
        : (['truncated', 'wrong-unit', 'garbage'] as const);
    for (const fault of faults) {
      test(`[01 §7] ${kind}: fault ${fault} is a timeout, the next request succeeds`, async () => {
        const { sim, read } = await setup(kind);
        sim.unit(1).fault(fault);

        expect(await read()).toMatchObject(TIMEOUT);

        expect(await read()).toEqual({ ok: true, result: [10] });
      });
    }

    const name = `[01 §7] ${kind}: fault disconnect is a timeout, then unreachable; it recovers`;
    test(name, { timeout: 15_000 }, async () => {
      const { sim, clock, read } = await setup(kind);
      sim.unit(1).fault('disconnect', { ms: 1500 });

      expect(await read()).toMatchObject(TIMEOUT);
      expect(await read(2)).toMatchObject({ ok: false, kind: 'unreachable' });

      // The same transport: line-kit reopens the line.
      await vi.waitFor(
        async () => {
          await clock.advance(millis(500));
          expect(await read()).toEqual({ ok: true, result: [10] });
        },
        { interval: 50, timeout: 8000 },
      );
    });
  }
});
