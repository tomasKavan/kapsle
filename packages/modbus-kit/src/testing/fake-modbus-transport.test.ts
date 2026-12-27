import { deadlineFrom, millis } from '@kapsle/module-sdk';
import { FakeCalendarClock, FakeClock } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { MODBUS_EXCEPTION_KINDS } from '../modbus-exception-kind.js';
import type { ModbusTransport } from '../modbus-transport.js';
import { modbusTransportContract, type ModbusTransportHarness } from './contract/index.js';
import { FakeModbusTransport, type Memory } from './fake-modbus-transport.js';

async function harness(): Promise<ModbusTransportHarness> {
  const clock = new FakeClock();
  const maxFailures = 3;
  const probeMs = millis(1000);
  const t = new FakeModbusTransport({ clock, maxFailures, probeMs });
  await t.open();
  return {
    transport: t,
    clock,
    maxFailures,
    probeMs,
    unit: (id, memory) => {
      t.unit(id, memory);
    },
    fail: (id, kind) => {
      t.unit(id).fail(kind);
    },
    gone: (id) => {
      t.unit(id).gone();
    },
    back: (id) => {
      t.unit(id).back();
    },
    close: () => t.close(),
  };
}

modbusTransportContract(harness);

const MEMORY: Partial<Memory> = {
  holdingRegisters: { 0: 10, 1: 11, 2: 12, 3: 13 },
};

const read = (t: ModbusTransport, unitId: number, address = 0, count = 1) =>
  t.readHoldingRegisters({ unitId, address, count });

/** Units 1, 2 and 3 with `MEMORY`, on a transport with the default breaker. */
async function opened(opts: { maxFailures?: number; probeMs?: number } = {}) {
  const clock = new FakeClock();
  const t = new FakeModbusTransport({ clock, ...opts });
  await t.open();
  const unit = t.unit(1, MEMORY);
  t.unit(2, MEMORY);
  t.unit(3, MEMORY);
  return { clock, t, unit };
}

/** Takes the unit offline with the default `maxFailures`; it answers again afterwards. */
async function goOffline(t: FakeModbusTransport, unitId: number): Promise<void> {
  t.unit(unitId).fail('timeout', { times: 2 });
  await read(t, unitId);
  await read(t, unitId);
}

/** Tells whether `pending` has settled. */
function watch(pending: Promise<unknown>): () => boolean {
  let done = false;
  void pending.finally(() => {
    done = true;
  });
  return () => done;
}

const OK = { ok: true, result: [10] };
const TIMEOUT = { ok: false, kind: 'timeout' };
const UNREACHABLE = { ok: false, kind: 'unreachable' };

describe('FakeModbusTransport', () => {
  it('[11 §5] MODBUS_EXCEPTION_KINDS holds all eleven', () => {
    expect([...MODBUS_EXCEPTION_KINDS].sort()).toEqual(
      [
        'illegal-function',
        'illegal-data-address',
        'illegal-data-value',
        'slave-device-failure',
        'acknowledge',
        'slave-device-busy',
        'negative-acknowledge',
        'memory-parity-error',
        'gateway-path-unavailable',
        'gateway-target-device-failed-to-respond',
        'unknown-exception',
      ].sort(),
    );
  });

  it('[11 §9.1] unit() creates the unit, then returns the same one', async () => {
    const { t, unit } = await opened();

    expect(t.unit(1)).toBe(unit);
    expect(t.unit(2)).not.toBe(unit);
  });

  it('[11 §9.1] the memory maps are read and set directly', async () => {
    const { t } = await opened();
    const unit = t.unit(4, {
      coils: { 1: true },
      discreteInputs: { 2: false },
      holdingRegisters: { 3: 30 },
      inputRegisters: { 4: 40 },
    });

    expect(unit.coils).toEqual(new Map([[1, true]]));
    expect(unit.discreteInputs).toEqual(new Map([[2, false]]));
    expect(unit.holdingRegisters).toEqual(new Map([[3, 30]]));
    expect(unit.inputRegisters).toEqual(new Map([[4, 40]]));

    unit.inputRegisters.set(4, 41);
    expect(await t.readInputRegisters({ unitId: 4, address: 4, count: 1 })).toEqual({
      ok: true,
      result: [41],
    });
    await t.writeSingleRegister({ unitId: 4, address: 3, value: 31 });
    expect(unit.holdingRegisters.get(3)).toBe(31);
  });

  it('[11 §9.1] `calls` holds every request in order', async () => {
    const { clock, t } = await opened();
    const at = { unitId: 1, address: 0 };

    await t.readCoils({ ...at, count: 1 });
    await t.readDiscreteInputs({ ...at, count: 2 });
    await clock.advance(millis(5));
    await t.readHoldingRegisters({ ...at, count: 3 });
    await t.readInputRegisters({ ...at, count: 4 });
    await t.writeSingleCoil({ ...at, value: true });
    await t.writeSingleRegister({ ...at, value: 7 });
    await t.writeMultipleCoils({ ...at, values: [true, false] });
    await t.writeMultipleRegisters({ ...at, values: [8, 9] });
    await t.updateRegister({ ...at, mask: 3, value: 1 });

    expect(t.calls).toEqual([
      { ...at, method: 'readCoils', count: 1, at: 0 },
      { ...at, method: 'readDiscreteInputs', count: 2, at: 0 },
      { ...at, method: 'readHoldingRegisters', count: 3, at: 5 },
      { ...at, method: 'readInputRegisters', count: 4, at: 5 },
      { ...at, method: 'writeSingleCoil', value: true, at: 5 },
      { ...at, method: 'writeSingleRegister', value: 7, at: 5 },
      { ...at, method: 'writeMultipleCoils', values: [true, false], at: 5 },
      { ...at, method: 'writeMultipleRegisters', values: [8, 9], at: 5 },
      { ...at, method: 'updateRegister', mask: 3, value: 1, at: 5 },
    ]);
  });

  it('[11 §9.1] `maxInFlight` is the most requests pending at once', async () => {
    const { clock, t, unit } = await opened();
    expect(t.maxInFlight).toBe(0);
    unit.delay(100);

    const pending = [read(t, 1), read(t, 1), read(t, 1)];
    await clock.advance(millis(100));
    await Promise.all(pending);
    await read(t, 2);

    expect(t.maxInFlight).toBe(3);
  });

  it('[11 §9.1] updateRegister is one entry in `calls`', async () => {
    const { t } = await opened();

    await t.updateRegister({ unitId: 1, address: 0, mask: 1, value: 1 });

    expect(t.calls.map((call) => call.method)).toEqual(['updateRegister']);
  });

  it.each(['timeout', 'unreachable'] as const)(
    '[11 §9.1] fail(%s) answers the next call only',
    async (kind) => {
      const { t, unit } = await opened();

      unit.fail(kind);

      expect(await read(t, 1)).toMatchObject({ ok: false, kind });
      expect(await read(t, 1)).toEqual(OK);
    },
  );

  it('[11 §9.1] fail(exception) answers a domain-error, for `times` calls', async () => {
    const { t, unit } = await opened();

    unit.fail('slave-device-busy', { times: 3 });

    for (let i = 0; i < 3; i += 1) {
      expect(await read(t, 1)).toMatchObject({
        ok: false,
        kind: 'domain-error',
        domainErrorKind: 'slave-device-busy',
      });
    }
    expect(await read(t, 1)).toEqual(OK);
  });

  it('[11 §9.1] fail(…, { address }) only hits calls that touch the address', async () => {
    const { t, unit } = await opened();
    unit.fail('illegal-data-value', { address: 2, times: 2 });

    expect(await read(t, 1, 0, 2)).toMatchObject({ ok: true });
    expect(await read(t, 1, 3)).toMatchObject({ ok: true });
    expect(await read(t, 1, 0, 3)).toMatchObject({ domainErrorKind: 'illegal-data-value' });
    expect(await t.writeMultipleRegisters({ unitId: 1, address: 1, values: [1, 1] })).toMatchObject(
      { domainErrorKind: 'illegal-data-value' },
    );
    expect(await read(t, 1, 2)).toMatchObject({ ok: true });
  });

  it('[11 §9.1] gone() times out every call; back() ends it', async () => {
    const { t, unit } = await opened({ maxFailures: 10 });

    unit.gone();
    for (let i = 0; i < 3; i += 1) expect(await read(t, 1)).toMatchObject(TIMEOUT);
    unit.back();

    expect(await read(t, 1)).toEqual(OK);
  });

  it('[11 §9.1] delay(ms) answers `ms` later on the clock', async () => {
    const { clock, t, unit } = await opened();
    unit.delay(100);

    const pending = read(t, 1);
    const done = watch(pending);
    await clock.advance(millis(99));
    expect(done()).toBe(false);
    await clock.advance(millis(1));

    expect(done()).toBe(true);
    expect(await pending).toEqual(OK);
  });

  it('[11 §9.1] a delay past the deadline gives `timeout`', async () => {
    const { clock, t, unit } = await opened();
    unit.delay(100);
    const request = { unitId: 1, address: 0, count: 1 };

    const late = t.readHoldingRegisters({
      ...request,
      deadline: deadlineFrom(clock, millis(50)),
    });
    await clock.advance(millis(100));
    expect(await late).toMatchObject(TIMEOUT);

    const inTime = t.readHoldingRegisters({
      ...request,
      deadline: deadlineFrom(clock, millis(200)),
    });
    await clock.advance(millis(100));
    expect(await inTime).toEqual(OK);
  });

  it('[11 §9] a deadline already passed gives `timeout`, the memory untouched', async () => {
    const { clock, t, unit } = await opened();
    const deadline = deadlineFrom(clock, millis(10));
    await clock.advance(millis(10));

    const outcome = await t.writeSingleRegister({ unitId: 1, address: 0, value: 99, deadline });

    expect(outcome).toMatchObject(TIMEOUT);
    expect(unit.holdingRegisters.get(0)).toBe(10);
    expect(t.health(1).state).toBe('unknown');
  });

  it('[11 §9.1] it never waits: a timeout arrives with the clock not moved', async () => {
    const { clock, t, unit } = await opened();
    unit.gone();

    expect(await read(t, 1)).toMatchObject(TIMEOUT);
    expect(clock.now()).toBe(0);
  });

  it.each([
    ['the defaults 2 and 5000', {}, 2, 5000],
    ['the values of the constructor', { maxFailures: 4, probeMs: 100 }, 4, 100],
  ])('[11 §9.1] maxFailures and probeMs: %s', async (_name, opts, maxFailures, probeMs) => {
    const { clock, t, unit } = await opened(opts);
    unit.fail('timeout', { times: maxFailures });

    for (let i = 0; i < maxFailures; i += 1) expect(await read(t, 1)).toMatchObject(TIMEOUT);
    expect(await read(t, 1)).toMatchObject(UNREACHABLE);
    await clock.advance(millis(probeMs - 1));
    expect(await read(t, 1)).toMatchObject(UNREACHABLE);
    await clock.advance(millis(1));

    expect(await read(t, 1)).toEqual(OK);
  });

  it('[11 §9.1] an offline unit does not touch its memory', async () => {
    const { t, unit } = await opened();
    await goOffline(t, 1);

    await t.writeSingleRegister({ unitId: 1, address: 0, value: 99 });
    await t.writeMultipleRegisters({ unitId: 1, address: 1, values: [99] });
    await t.updateRegister({ unitId: 1, address: 2, mask: 65535, value: 99 });

    expect([...unit.holdingRegisters.values()]).toEqual([10, 11, 12, 13]);
  });

  it('[11 §4] health: unknown → online → degraded → offline', async () => {
    const { t, unit } = await opened();
    expect(t.health(1).state).toBe('unknown');

    await read(t, 1);
    expect(t.health(1)).toMatchObject({ state: 'online', consecutiveFailures: 0 });
    unit.gone();
    await read(t, 1);
    expect(t.health(1)).toMatchObject({ state: 'degraded', consecutiveFailures: 1 });
    await read(t, 1);
    expect(t.health(1)).toMatchObject({ state: 'offline', consecutiveFailures: 2 });
  });

  it('[11 §4] health: `probing` while the probe is on the wire, other calls refused', async () => {
    const { clock, t, unit } = await opened();
    await goOffline(t, 1);
    unit.delay(100);
    await clock.advance(millis(5000));

    const probe = read(t, 1);
    await clock.advance(millis(0));
    expect(t.health(1).state).toBe('probing');
    expect(t.health().state).toBe('offline');
    expect(await read(t, 1)).toMatchObject(UNREACHABLE);
    expect(t.health(1).state).toBe('probing');
    await clock.advance(millis(100));

    expect(await probe).toEqual(OK);
    expect(t.health(1).state).toBe('online');
  });

  it('[11 §4] a failed probe: offline again, the next probe after probeMs', async () => {
    const { clock, t, unit } = await opened();
    unit.gone();
    await read(t, 1);
    await read(t, 1);
    await clock.advance(millis(5000));

    expect(await read(t, 1)).toMatchObject(TIMEOUT);
    expect(t.health(1).state).toBe('offline');
    await clock.advance(millis(4999));
    expect(await read(t, 1)).toMatchObject(UNREACHABLE);
    await clock.advance(millis(1));
    expect(await read(t, 1)).toMatchObject(TIMEOUT);
  });

  it('[11 §4] line state for each mix of units', async () => {
    const { clock, t } = await opened();
    const line = () => t.health().state;
    expect(line()).toBe('unknown');

    await read(t, 1);
    expect(line()).toBe('online');
    await read(t, 2);
    expect(line()).toBe('online');
    expect(t.health(3).state).toBe('unknown');

    t.unit(2).fail('timeout');
    await read(t, 2);
    expect(line(), 'online + degraded').toBe('degraded');
    t.unit(2).fail('timeout');
    await read(t, 2);
    expect(line(), 'online + offline').toBe('degraded');
    t.unit(1).fail('timeout');
    await read(t, 1);
    expect(line(), 'degraded + offline').toBe('degraded');
    t.unit(1).fail('timeout');
    await read(t, 1);
    expect(line(), 'offline + offline').toBe('offline');

    t.unit(1).delay(100);
    await clock.advance(millis(5000));
    const probe = read(t, 1);
    await clock.advance(millis(0));
    expect(line(), 'probing + offline').toBe('offline');
    await clock.advance(millis(100));
    await probe;
  });

  it('[11 §4] an exception is an answer', async () => {
    const { t, unit } = await opened();
    unit.fail('timeout');
    await read(t, 1);

    unit.fail('slave-device-failure', { times: 3 });
    for (let i = 0; i < 3; i += 1) {
      expect(await read(t, 1)).toMatchObject({ domainErrorKind: 'slave-device-failure' });
      expect(t.health(1)).toMatchObject({ state: 'online', consecutiveFailures: 0 });
    }
  });

  it.each(['gateway-path-unavailable', 'gateway-target-device-failed-to-respond'] as const)(
    '[11 §4] %s is a failure, and the caller still gets it',
    async (kind) => {
      const { t, unit } = await opened();
      unit.fail(kind, { times: 2 });
      const exception = { ok: false, kind: 'domain-error', domainErrorKind: kind };

      expect(await read(t, 1)).toMatchObject(exception);
      expect(t.health(1).state).toBe('degraded');
      expect(await read(t, 1)).toMatchObject(exception);
      expect(t.health(1).state).toBe('offline');
      expect(await read(t, 1)).toMatchObject(UNREACHABLE);
    },
  );

  it('[11 §4] a request refused because the unit is offline changes no health', async () => {
    const { t } = await opened();
    await read(t, 2);
    await goOffline(t, 1);
    const before = [t.health(1), t.health()];

    expect(await read(t, 1)).toMatchObject(UNREACHABLE);

    expect([t.health(1), t.health()]).toEqual(before);
  });

  it('[11 §4] line consecutiveFailures: any unit counts, any answer resets', async () => {
    const { t } = await opened();
    t.unit(1).fail('timeout');
    t.unit(2).fail('timeout');

    await read(t, 1);
    await read(t, 2);
    expect(t.health().consecutiveFailures).toBe(2);
    await read(t, 3);

    expect(t.health().consecutiveFailures).toBe(0);
    expect(t.health(1).consecutiveFailures).toBe(1);
  });

  it('[11 §4] lastSuccessAt is calendar time; the line has the latest of its units', async () => {
    const clock = new FakeClock(millis(500));
    const calendar = new FakeCalendarClock('2026-01-01T00:00:00Z', clock);
    const t = new FakeModbusTransport({ clock, calendar });
    await t.open();
    t.unit(1, MEMORY);
    t.unit(2, MEMORY);
    const first = calendar.now();

    await read(t, 1);
    await clock.advance(millis(1000));
    const second = calendar.now();
    await read(t, 2);
    await clock.advance(millis(1000));
    t.unit(2).fail('timeout');
    await read(t, 2);

    expect(t.health(1).lastSuccessAt).toEqual(first);
    expect(t.health(2).lastSuccessAt).toEqual(second);
    expect(t.health().lastSuccessAt).toEqual(second);
  });
});
