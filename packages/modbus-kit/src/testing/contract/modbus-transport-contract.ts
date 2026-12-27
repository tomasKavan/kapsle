import { RejectedPayload } from '@kapsle/driver-kit';
import { millis } from '@kapsle/module-sdk';
import type { Clock, Millis } from '@kapsle/module-sdk';
import type { FakeClock } from '@kapsle/module-sdk/testing';
import { describe, expect, it, onTestFinished } from 'vitest';

import { MODBUS_EXCEPTION_KINDS, type ModbusExceptionKind } from '../../modbus-exception-kind.js';
import type { ModbusTransport } from '../../modbus-transport.js';
import type { Memory } from '../fake-modbus-transport.js';

/** A transport and the units at its far end. */
export interface ModbusTransportHarness {
  /** Open. */
  readonly transport: ModbusTransport;
  /** The clock of the transport. */
  readonly clock: Clock & Pick<FakeClock, 'advance'>;
  /** As the transport was built with. */
  readonly maxFailures: number;
  readonly probeMs: Millis;
  /** A unit with exactly these addresses. */
  unit(id: number, memory: Partial<Memory>): void;
  /** The unit answers its next request with this exception. */
  fail(id: number, kind: ModbusExceptionKind): void;
  /** The unit stops answering. */
  gone(id: number): void;
  /** The unit answers again. */
  back(id: number): void;
  /** Ends the transport and the units. */
  close(): Promise<void>;
}

/** `length` addresses from `start`, each holding `value`. */
function block<T>(start: number, length: number, value: T): Record<number, T> {
  return Object.fromEntries(Array.from({ length }, (_, i) => [start + i, value]));
}

const times = <T>(length: number, value: T): T[] => Array.from({ length }, () => value);

/** Address 0 and 1 of every space. */
const SMALL: Memory = {
  coils: { 0: false, 1: false },
  discreteInputs: { 0: true, 1: false },
  holdingRegisters: { 0: 10, 1: 11 },
  inputRegisters: { 0: 20, 1: 21 },
};

const read = (t: ModbusTransport, unitId: number) =>
  t.readHoldingRegisters({ unitId, address: 0, count: 1 });

/** Every method once, at `address`. */
const everyMethod = (t: ModbusTransport, unitId: number, address: number) => [
  () => t.readCoils({ unitId, address, count: 1 }),
  () => t.readDiscreteInputs({ unitId, address, count: 1 }),
  () => t.readHoldingRegisters({ unitId, address, count: 1 }),
  () => t.readInputRegisters({ unitId, address, count: 1 }),
  () => t.writeSingleCoil({ unitId, address, value: true }),
  () => t.writeSingleRegister({ unitId, address, value: 1 }),
  () => t.writeMultipleCoils({ unitId, address, values: [true] }),
  () => t.writeMultipleRegisters({ unitId, address, values: [1] }),
  () => t.updateRegister({ unitId, address, mask: 1, value: 1 }),
];

type Request = (t: ModbusTransport) => Promise<unknown>;

const at = { unitId: 1, address: 0 };

/** One step outside each bound of 11 §4. */
const OUTSIDE: readonly (readonly [string, Request])[] = [
  ['unitId -1', (t) => t.writeSingleRegister({ ...at, unitId: -1, value: 1 })],
  ['unitId 256', (t) => t.writeSingleRegister({ ...at, unitId: 256, value: 1 })],
  ['address -1', (t) => t.writeSingleRegister({ ...at, address: -1, value: 1 })],
  ['address 65536', (t) => t.writeSingleRegister({ ...at, address: 65536, value: 1 })],
  ['readCoils count 0', (t) => t.readCoils({ ...at, count: 0 })],
  ['readCoils count 2001', (t) => t.readCoils({ ...at, count: 2001 })],
  ['readDiscreteInputs count 0', (t) => t.readDiscreteInputs({ ...at, count: 0 })],
  ['readDiscreteInputs count 2001', (t) => t.readDiscreteInputs({ ...at, count: 2001 })],
  ['readHoldingRegisters count 0', (t) => t.readHoldingRegisters({ ...at, count: 0 })],
  ['readHoldingRegisters count 126', (t) => t.readHoldingRegisters({ ...at, count: 126 })],
  ['readInputRegisters count 0', (t) => t.readInputRegisters({ ...at, count: 0 })],
  ['readInputRegisters count 126', (t) => t.readInputRegisters({ ...at, count: 126 })],
  ['writeMultipleCoils 0 values', (t) => t.writeMultipleCoils({ ...at, values: [] })],
  [
    'writeMultipleCoils 1969 values',
    (t) => t.writeMultipleCoils({ ...at, values: times(1969, true) }),
  ],
  ['writeMultipleRegisters 0 values', (t) => t.writeMultipleRegisters({ ...at, values: [] })],
  [
    'writeMultipleRegisters 124 values',
    (t) => t.writeMultipleRegisters({ ...at, values: times(124, 1) }),
  ],
  [
    'read address + count 65537',
    (t) => t.readHoldingRegisters({ ...at, address: 65535, count: 2 }),
  ],
  [
    'write address + length 65537',
    (t) => t.writeMultipleRegisters({ ...at, address: 65535, values: [1, 1] }),
  ],
  ['register value -1', (t) => t.writeSingleRegister({ ...at, value: -1 })],
  ['register value 65536', (t) => t.writeSingleRegister({ ...at, value: 65536 })],
  ['one of values -1', (t) => t.writeMultipleRegisters({ ...at, values: [1, -1] })],
  ['one of values 65536', (t) => t.writeMultipleRegisters({ ...at, values: [1, 65536] })],
  ['mask -1', (t) => t.updateRegister({ ...at, mask: -1, value: 1 })],
  ['mask 65536', (t) => t.updateRegister({ ...at, mask: 65536, value: 1 })],
  ['updateRegister value -1', (t) => t.updateRegister({ ...at, mask: 1, value: -1 })],
  ['updateRegister value 65536', (t) => t.updateRegister({ ...at, mask: 1, value: 65536 })],
];

const NOT_INTEGERS: readonly (readonly [string, Request])[] = [
  ['unitId', (t) => t.writeSingleRegister({ ...at, unitId: 1.5, value: 1 })],
  ['address', (t) => t.writeSingleRegister({ ...at, address: 0.5, value: 1 })],
  ['count', (t) => t.readHoldingRegisters({ ...at, count: 1.5 })],
  ['count NaN', (t) => t.readCoils({ ...at, count: Number.NaN })],
  ['value', (t) => t.writeSingleRegister({ ...at, value: 1.5 })],
  ['one of values', (t) => t.writeMultipleRegisters({ ...at, values: [1, 1.5] })],
  ['mask', (t) => t.updateRegister({ ...at, mask: 1.5, value: 1 })],
  ['updateRegister value', (t) => t.updateRegister({ ...at, mask: 1, value: 1.5 })],
];

/**
 * What every `ModbusTransport` on a wire of its own promises (11 §9.1).
 *
 * @param make a new harness for each case
 */
export function modbusTransportContract(
  make: () => ModbusTransportHarness | Promise<ModbusTransportHarness>,
): void {
  async function setup(): Promise<ModbusTransportHarness> {
    const h = await make();
    onTestFinished(() => h.close());
    return h;
  }

  /** A harness with unit 1 holding `SMALL`. */
  async function small(): Promise<{ h: ModbusTransportHarness; t: ModbusTransport }> {
    const h = await setup();
    h.unit(1, SMALL);
    return { h, t: h.transport };
  }

  /** Moves the clock until `pending` settles: a timeout needs the clock of a real engine. */
  async function settled<T>(h: ModbusTransportHarness, pending: Promise<T>): Promise<T> {
    const state = { done: false };
    const isDone = (): boolean => state.done;
    const tracked = pending.finally(() => {
      state.done = true;
    });
    tracked.catch(() => undefined);
    await h.clock.advance(millis(0));
    for (let ms = 0; !isDone() && ms < 60_000; ms += 1) await h.clock.advance(millis(1));
    expect(isDone(), 'the request settled').toBe(true);
    return tracked;
  }

  /** Silences the unit until its breaker opens, then lets it answer again. */
  async function goOffline(h: ModbusTransportHarness, unitId: number): Promise<void> {
    h.gone(unitId);
    for (let i = 0; i < h.maxFailures; i += 1) {
      expect(await settled(h, read(h.transport, unitId))).toMatchObject({ kind: 'timeout' });
    }
    h.back(unitId);
  }

  describe('[11 §9.1] modbusTransportContract', () => {
    it('[11 §9.1] a single coil write is read back', async () => {
      const { t } = await small();

      await t.writeSingleCoil({ ...at, value: true });

      expect(await t.readCoils({ ...at, count: 2 })).toEqual({ ok: true, result: [true, false] });
    });

    it('[11 §9.1] a single register write is read back', async () => {
      const { t } = await small();

      await t.writeSingleRegister({ ...at, value: 7 });

      expect(await t.readHoldingRegisters({ ...at, count: 2 })).toEqual({
        ok: true,
        result: [7, 11],
      });
    });

    it('[11 §9.1] a multiple coil write is read back', async () => {
      const { t } = await small();

      await t.writeMultipleCoils({ ...at, values: [true, true] });

      expect(await t.readCoils({ ...at, count: 2 })).toEqual({ ok: true, result: [true, true] });
    });

    it('[11 §9.1] a multiple register write is read back', async () => {
      const { t } = await small();

      await t.writeMultipleRegisters({ ...at, values: [100, 101] });

      expect(await t.readHoldingRegisters({ ...at, count: 2 })).toEqual({
        ok: true,
        result: [100, 101],
      });
    });

    it('[11 §4] updateRegister keeps the bits outside `mask`, returns the written value', async () => {
      const h = await setup();
      h.unit(1, { holdingRegisters: { 0: 0b1010 } });
      const t = h.transport;

      const outcome = await t.updateRegister({ ...at, mask: 0b0110, value: 0b0101 });

      expect(outcome).toEqual({ ok: true, result: 0b1100 });
      expect(await read(t, 1)).toEqual({ ok: true, result: [0b1100] });
    });

    it('[11 §9.1] the four spaces are separate', async () => {
      const { t } = await small();

      await t.writeSingleCoil({ ...at, value: true });
      await t.writeSingleRegister({ ...at, value: 7 });

      expect(await t.readCoils({ ...at, count: 1 })).toEqual({ ok: true, result: [true] });
      expect(await t.readDiscreteInputs({ ...at, count: 2 })).toEqual({
        ok: true,
        result: [true, false],
      });
      expect(await t.readHoldingRegisters({ ...at, count: 1 })).toEqual({ ok: true, result: [7] });
      expect(await t.readInputRegisters({ ...at, count: 2 })).toEqual({
        ok: true,
        result: [20, 21],
      });
    });

    it('[11 §9.1] an address the unit lacks answers illegal-data-address', async () => {
      const { t } = await small();

      for (const request of everyMethod(t, 1, 9)) {
        expect(await request()).toMatchObject({
          ok: false,
          kind: 'domain-error',
          domainErrorKind: 'illegal-data-address',
        });
      }
      expect(await t.readHoldingRegisters({ ...at, address: 1, count: 2 })).toMatchObject({
        ok: false,
        domainErrorKind: 'illegal-data-address',
      });
    });

    it('[11 §4] single writes echo the value, multiple writes return nothing', async () => {
      const { t } = await small();

      expect(await t.writeSingleCoil({ ...at, value: true })).toEqual({ ok: true, result: true });
      expect(await t.writeSingleRegister({ ...at, value: 7 })).toEqual({ ok: true, result: 7 });
      expect(await t.writeMultipleCoils({ ...at, values: [true] })).toEqual({
        ok: true,
        result: undefined,
      });
      expect(await t.writeMultipleRegisters({ ...at, values: [1] })).toEqual({
        ok: true,
        result: undefined,
      });
    });

    it('[11 §4] limits: unitId 0 and 255, address 0 and 65535 pass', async () => {
      const h = await setup();
      const t = h.transport;
      for (const unitId of [0, 255]) {
        h.unit(unitId, { holdingRegisters: { 0: 1, 65535: 2 } });
        expect(await t.readHoldingRegisters({ unitId, address: 0, count: 1 })).toEqual({
          ok: true,
          result: [1],
        });
        expect(await t.readHoldingRegisters({ unitId, address: 65535, count: 1 })).toEqual({
          ok: true,
          result: [2],
        });
      }
    });

    it('[11 §4] limits: the largest reads and writes pass', async () => {
      const h = await setup();
      h.unit(1, {
        coils: block(0, 2000, false),
        discreteInputs: block(0, 2000, true),
        holdingRegisters: block(0, 125, 3),
        inputRegisters: block(0, 125, 4),
      });
      const t = h.transport;

      expect(await t.readCoils({ ...at, count: 2000 })).toEqual({
        ok: true,
        result: times(2000, false),
      });
      expect(await t.readDiscreteInputs({ ...at, count: 2000 })).toEqual({
        ok: true,
        result: times(2000, true),
      });
      expect(await t.readHoldingRegisters({ ...at, count: 125 })).toEqual({
        ok: true,
        result: times(125, 3),
      });
      expect(await t.readInputRegisters({ ...at, count: 125 })).toEqual({
        ok: true,
        result: times(125, 4),
      });
      expect(await t.writeMultipleCoils({ ...at, values: times(1968, true) })).toMatchObject({
        ok: true,
      });
      expect(await t.writeMultipleRegisters({ ...at, values: times(123, 5) })).toMatchObject({
        ok: true,
      });
    });

    it('[11 §4] limits: a write of one value passes', async () => {
      const { t } = await small();

      expect(await t.writeMultipleCoils({ ...at, values: [true] })).toMatchObject({ ok: true });
      expect(await t.writeMultipleRegisters({ ...at, values: [1] })).toMatchObject({ ok: true });
    });

    it('[11 §4] limits: address + count of 65536 passes', async () => {
      const h = await setup();
      h.unit(1, { holdingRegisters: block(65411, 125, 6) });
      const t = h.transport;

      expect(await t.readHoldingRegisters({ unitId: 1, address: 65411, count: 125 })).toEqual({
        ok: true,
        result: times(125, 6),
      });
      expect(
        await t.writeMultipleRegisters({ unitId: 1, address: 65534, values: [1, 2] }),
      ).toMatchObject({ ok: true });
    });

    it('[11 §4] limits: value and mask of 0 and 65535 pass', async () => {
      const { t } = await small();

      for (const value of [0, 65535]) {
        expect(await t.writeSingleRegister({ ...at, value })).toEqual({ ok: true, result: value });
        expect(await t.writeMultipleRegisters({ ...at, values: [value] })).toMatchObject({
          ok: true,
        });
      }
      expect(await t.updateRegister({ ...at, mask: 65535, value: 0 })).toEqual({
        ok: true,
        result: 0,
      });
      expect(await t.updateRegister({ ...at, mask: 0, value: 65535 })).toEqual({
        ok: true,
        result: 0,
      });
    });

    /** Each request rejects; the memory and the health are as before. */
    async function refused(
      h: ModbusTransportHarness,
      requests: readonly (readonly [string, Request])[],
    ): Promise<void> {
      const t = h.transport;
      const state = async () => [
        await t.readCoils({ ...at, count: 2 }),
        await t.readHoldingRegisters({ ...at, count: 2 }),
      ];
      const before = await state();
      const health = [t.health(1), t.health()];

      for (const [name, request] of requests) {
        await expect(request(t), name).rejects.toBeInstanceOf(RejectedPayload);
      }

      expect([t.health(1), t.health()]).toEqual(health);
      expect(await state()).toEqual(before);
    }

    it('[11 §4] limits: one step outside each bound rejects, memory untouched', async () => {
      const { h } = await small();

      await refused(h, OUTSIDE);
    });

    it('[11 §4] limits: a value that is not an integer rejects, memory untouched', async () => {
      const { h } = await small();

      await refused(h, NOT_INTEGERS);
    });

    it('[11 §4] limits are checked before the breaker: an offline unit rejects too', async () => {
      const { h, t } = await small();
      await goOffline(h, 1);
      const health = [t.health(1), t.health()];

      for (const [name, request] of [...OUTSIDE, ...NOT_INTEGERS]) {
        // Only requests that still name unit 1.
        if (name.startsWith('unitId')) continue;
        await expect(request(t), name).rejects.toBeInstanceOf(RejectedPayload);
      }

      expect([t.health(1), t.health()]).toEqual(health);
    });

    it.each(MODBUS_EXCEPTION_KINDS)(
      '[11 §5] the exception %s is a domain-error of that kind, info.code a number',
      async (kind) => {
        const { h, t } = await small();
        h.fail(1, kind);

        const outcome = await read(t, 1);
        const someNumber: unknown = expect.any(Number);

        expect(outcome).toMatchObject({
          ok: false,
          kind: 'domain-error',
          domainErrorKind: kind,
          info: { code: someNumber },
        });
        expect(await read(t, 1)).toEqual({ ok: true, result: [10] });
      },
    );

    it('[11 §9.1] a silent unit settles with `timeout`, never hangs', async () => {
      const { h, t } = await small();
      h.gone(1);

      expect(await settled(h, read(t, 1))).toMatchObject({ ok: false, kind: 'timeout' });
      expect(await settled(h, t.writeSingleRegister({ ...at, value: 7 }))).toMatchObject({
        ok: false,
        kind: 'timeout',
      });
    });

    it('[11 §9.1] after maxFailures the unit answers `unreachable` at once', async () => {
      const { h, t } = await small();
      await goOffline(h, 1);

      // No clock movement, and the unit would answer if it were asked.
      for (const request of everyMethod(t, 1, 0)) {
        expect(await request()).toMatchObject({ ok: false, kind: 'unreachable' });
      }
    });

    it('[11 §9.1] an offline unit leaves other units untouched', async () => {
      const { h, t } = await small();
      h.unit(2, SMALL);
      await goOffline(h, 1);

      expect(await read(t, 2)).toEqual({ ok: true, result: [10] });
      expect(t.health(2).state).toBe('online');
    });

    it('[11 §9.1] after probeMs one call goes through; success brings the unit back', async () => {
      const { h, t } = await small();
      await goOffline(h, 1);
      const half = millis(Math.floor(h.probeMs / 2));

      await h.clock.advance(half);
      expect(await read(t, 1)).toMatchObject({ ok: false, kind: 'unreachable' });
      await h.clock.advance(millis(h.probeMs - half));

      expect(await read(t, 1)).toEqual({ ok: true, result: [10] });
      expect(await read(t, 1)).toEqual({ ok: true, result: [10] });
      expect(t.health(1).state).toBe('online');
    });

    it('[11 §9.1] health() of the unit and the line follows each breaker step', async () => {
      const { h, t } = await small();
      h.unit(2, SMALL);
      const unknown = { state: 'unknown', consecutiveFailures: 0, lastSuccessAt: null };
      expect(t.health(1)).toEqual(unknown);
      expect(t.health()).toEqual(unknown);

      await read(t, 1);
      await read(t, 2);
      const someDate: unknown = expect.any(Date);
      const online = { state: 'online', consecutiveFailures: 0, lastSuccessAt: someDate };
      expect(t.health(1)).toEqual(online);
      expect(t.health()).toEqual(online);

      h.gone(1);
      for (let failures = 1; failures <= h.maxFailures; failures += 1) {
        await settled(h, read(t, 1));
        expect(t.health(1)).toMatchObject({
          state: failures < h.maxFailures ? 'degraded' : 'offline',
          consecutiveFailures: failures,
        });
        expect(t.health()).toMatchObject({ state: 'degraded', consecutiveFailures: failures });
      }

      h.back(1);
      await h.clock.advance(h.probeMs);
      await read(t, 1);
      expect(t.health(1)).toEqual(online);
      expect(t.health()).toEqual(online);
    });
  });
}
