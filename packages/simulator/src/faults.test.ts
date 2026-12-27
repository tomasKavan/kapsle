import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FaultKind } from './fault.js';
import { decodeMbap, encodeMbap } from './mbap.js';
import { modbusAddress } from './modbus-address.js';
import { decodeRtu, encodeRtu } from './rtu.js';
import { createSlave, type SlaveOptions } from './slave.js';
import { createUnit, type Unit } from './unit.js';

const bytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.split(' '), (byte) => Number.parseInt(byte, 16));

/** Holding registers 0–3, named `R0`…`R3`. */
const unitWithRegisters = (): Unit =>
  createUnit({
    items: [0, 1, 2, 3].map((address) => ({
      kind: 'word' as const,
      space: 'holding' as const,
      name: `R${String(address)}`,
      address: modbusAddress(address),
      writable: true,
    })),
  });

const READ_R0 = '03 00 00 00 01';
const WRITE_R0 = '06 00 00 00 07';
/** The reply to `READ_R0` while `R0` holds 0. */
const R0_IS_0 = '03 02 00 00';

/** An RTU reply frame, as numbers. */
const reply = (pdu: string, unit = 1): number[] => [...encodeRtu({ unit, pdu: bytes(pdu) })];

/** One line with units 1 and 2. */
function setup(framing: SlaveOptions['framing'] = 'rtu') {
  const sent: number[][] = [];
  const drops: number[] = [];
  const slave = createSlave({
    framing,
    units: new Map([
      [1, unitWithRegisters()],
      [2, unitWithRegisters()],
    ]),
    wire: { send: (frame) => sent.push([...frame]), drop: (ms) => drops.push(ms) },
  });
  const receive = (pdu: string, id = 1): void => {
    slave.receive(
      framing === 'rtu'
        ? encodeRtu({ unit: id, pdu: bytes(pdu) })
        : encodeMbap({ transaction: 7, unit: id, pdu: bytes(pdu) }),
    );
  };
  /** The one frame on the line. */
  const only = (): Uint8Array => {
    expect(sent).toHaveLength(1);
    return Uint8Array.from(sent[0] ?? []);
  };

  return { slave, unit: slave.unit(1), sent, drops, receive, only };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('fixed rules', () => {
  it('[01 §4] requests are answered as they arrive; a delayed reply does not hold the others', () => {
    const { unit, sent, receive } = setup();
    unit.fault('late-response', { ms: 800 });

    receive(WRITE_R0);
    receive('03 00 01 00 01');
    receive(READ_R0, 2);

    expect(sent).toEqual([reply('03 02 00 00'), reply(R0_IS_0, 2)]);
    vi.advanceTimersByTime(800);
    expect(sent[2]).toEqual(reply(WRITE_R0));
  });

  it('[01 §4] a reply is built when its request arrives: a late reply carries the old values', () => {
    const { unit, sent, receive } = setup();
    unit.fault('late-response', { ms: 800 });

    receive(READ_R0);
    unit.set('R0', 9);
    receive(READ_R0);
    vi.advanceTimersByTime(800);

    expect(sent).toEqual([reply('03 02 00 09'), reply(R0_IS_0)]);
  });
});

describe('faults', () => {
  it('[01 §5] exception: an exception reply with `code`; the write is not applied', () => {
    const { unit, sent, receive } = setup();
    const onWrite = vi.fn();
    unit.onWrite(onWrite);
    unit.fault('exception', { code: 6 });

    receive(WRITE_R0);

    expect(sent).toEqual([reply('86 06')]);
    expect(unit.get('R0')).toBe(0);
    expect(onWrite).not.toHaveBeenCalled();
  });

  it('[01 §5] timeout: no reply; the write is applied', () => {
    const { unit, sent, receive } = setup();
    unit.fault('timeout');

    receive(WRITE_R0);
    vi.runAllTimers();

    expect(sent).toEqual([]);
    expect(unit.get('R0')).toBe(7);
  });

  it('[01 §5] late-response: the reply, `ms` later; the write is applied', () => {
    const { unit, sent, receive } = setup();
    unit.fault('late-response', { ms: 800 });

    receive(WRITE_R0);
    expect(unit.get('R0')).toBe(7);
    vi.advanceTimersByTime(799);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);

    expect(sent).toEqual([reply(WRITE_R0)]);
  });

  it('[01 §5] truncated: only the first bytes of the reply; the write is applied', () => {
    const { unit, receive, only } = setup();
    unit.fault('truncated');

    receive(WRITE_R0);

    const whole = reply(WRITE_R0);
    const cut = [...only()];
    expect(cut.length).toBeGreaterThan(0);
    expect(cut.length).toBeLessThan(whole.length);
    expect(cut).toEqual(whole.slice(0, cut.length));
    expect(unit.get('R0')).toBe(7);
  });

  it('[01 §5] bad-crc: a reply with a wrong CRC on RTU; the write is applied', () => {
    const { unit, receive, only } = setup();
    unit.fault('bad-crc');

    receive(WRITE_R0);

    const whole = reply(WRITE_R0);
    const bad = [...only()];
    expect(bad).toHaveLength(whole.length);
    expect(bad.slice(0, -2)).toEqual(whole.slice(0, -2));
    expect(bad.slice(-2)).not.toEqual(whole.slice(-2));
    expect(unit.get('R0')).toBe(7);
  });

  it('[01 §5] bad-crc: throws on TCP', () => {
    const { unit, receive, only } = setup('mbap');

    expect(() => {
      unit.fault('bad-crc');
    }).toThrow();

    // No fault is left behind.
    receive(READ_R0);
    expect([...only()]).toEqual([...encodeMbap({ transaction: 7, unit: 1, pdu: bytes(R0_IS_0) })]);
  });

  it('[01 §5] wrong-unit: a reply with another unit id; the write is applied', () => {
    const { unit, receive, only } = setup();
    unit.fault('wrong-unit');

    receive(WRITE_R0);

    const frame = decodeRtu(only());
    expect(frame?.unit).toBeDefined();
    expect(frame?.unit).not.toBe(1);
    expect([...(frame?.pdu ?? [])]).toEqual([...bytes(WRITE_R0)]);
    expect(unit.get('R0')).toBe(7);
  });

  it('[01 §5] wrong-unit: on TCP the transaction id stays', () => {
    const { unit, receive, only } = setup('mbap');
    unit.fault('wrong-unit');

    receive(READ_R0);

    const frame = decodeMbap(only());
    expect(frame?.unit).toBeDefined();
    expect(frame?.unit).not.toBe(1);
    expect(frame?.transaction).toBe(7);
    expect([...(frame?.pdu ?? [])]).toEqual([...bytes(R0_IS_0)]);
  });

  it('[01 §5] garbage: other bytes instead of the reply; the write is applied', () => {
    const { unit, receive, only } = setup();
    unit.fault('garbage');

    receive(WRITE_R0);

    const garbage = [...only()];
    expect(garbage.length).toBeGreaterThan(0);
    expect(garbage).not.toEqual(reply(WRITE_R0));
    expect(unit.get('R0')).toBe(7);
  });

  it('[01 §5] disconnect: no reply, the line is told to drop for `ms`; the write is applied', () => {
    const { unit, sent, drops, receive } = setup();
    unit.fault('disconnect', { ms: 500 });

    receive(WRITE_R0);
    vi.runAllTimers();

    expect(sent).toEqual([]);
    expect(drops).toEqual([500]);
    expect(unit.get('R0')).toBe(7);
  });
});

describe('which requests a fault hits', () => {
  it.each<FaultKind>(['timeout', 'exception'])('[01 §5] `times` defaults to 1: %s', (kind) => {
    const { unit, sent, receive } = setup();
    unit.fault(kind, { code: 4 });

    receive(READ_R0);
    const spoiled = sent.length;
    receive(READ_R0);

    expect(sent).toHaveLength(spoiled + 1);
    expect(sent.at(-1)).toEqual(reply(R0_IS_0));
  });

  it('[01 §5] `times`: the next matching requests', () => {
    const { unit, sent, receive } = setup();
    unit.fault('timeout', { times: 2 });

    receive(READ_R0);
    receive(READ_R0);
    expect(sent).toEqual([]);
    receive(READ_R0);

    expect(sent).toEqual([reply(R0_IS_0)]);
  });

  it.each([
    ['starts at it', '03 00 02 00 01'],
    ['reads across it', '03 00 01 00 03'],
    ['writes it', '06 00 02 00 01'],
    ['writes across it', '10 00 01 00 02 04 00 01 00 01'],
  ])('[01 §5] `address`: a request that %s is hit', (_, request) => {
    const { unit, sent, receive } = setup();
    unit.fault('timeout', { address: 2 });

    receive(request);

    expect(sent).toEqual([]);
  });

  it('[01 §5] `address`: other requests pass and do not use up `times`', () => {
    const { unit, sent, receive } = setup();
    unit.fault('timeout', { address: 2 });

    receive(READ_R0);
    receive('03 00 00 00 02');
    receive('03 00 03 00 01');
    expect(sent).toHaveLength(3);
    receive('03 00 02 00 01');

    expect(sent).toHaveLength(3);
  });

  it('[01 §5] a fault of one unit does not hit another', () => {
    const { unit, sent, receive } = setup();
    unit.fault('timeout');

    receive(READ_R0, 2);
    expect(sent).toEqual([reply(R0_IS_0, 2)]);
    receive(READ_R0);

    expect(sent).toHaveLength(1);
  });
});

describe('a unit that disappears', () => {
  it('[01 §1] `gone`: answers nothing until `back`', () => {
    const { unit, sent, receive } = setup();
    unit.gone();

    receive(READ_R0);
    receive(READ_R0);
    vi.runAllTimers();
    expect(sent).toEqual([]);

    receive(READ_R0, 2);
    expect(sent).toEqual([reply(R0_IS_0, 2)]);

    unit.back();
    receive(READ_R0);
    expect(sent).toEqual([reply(R0_IS_0, 2), reply(R0_IS_0)]);
  });

  it('[01 §1] `close` drops the replies still waiting', () => {
    const { slave, unit, sent, receive } = setup();
    unit.fault('late-response', { ms: 800 });
    receive(READ_R0);

    slave.close();
    vi.runAllTimers();

    expect(sent).toEqual([]);
  });
});

describe('a unit from a memory', () => {
  /** A slave that serves unit 3 from a memory, and nothing else. */
  function memory() {
    const sent: number[][] = [];
    const slave = createSlave({
      framing: 'rtu',
      units: new Map(),
      wire: { send: (frame) => sent.push([...frame]), drop: () => undefined },
    });
    slave.addUnit(3, { discreteInputs: { 0: true, 1: false }, holdingRegisters: { 0: 0 } });
    const receive = (pdu: string): void => {
      slave.receive(encodeRtu({ unit: 3, pdu: bytes(pdu) }));
    };
    return { unit: slave.unit(3), sent, receive };
  }

  it('[simulator/01 §1.1] a fault with `address` hits the FC 2 requests that touch it', () => {
    const { unit, sent, receive } = memory();
    unit.fault('timeout', { address: 1 });

    receive('02 00 00 00 01');
    expect(sent).toEqual([reply('02 01 01', 3)]);
    receive('02 00 00 00 02');
    expect(sent).toHaveLength(1);
    receive('02 00 00 00 02');

    expect(sent).toEqual([reply('02 01 01', 3), reply('02 01 01', 3)]);
  });

  it('[simulator/01 §1.1] a fault on FC 2: an exception, a late reply', () => {
    const { unit, sent, receive } = memory();
    unit.fault('exception', { code: 6 });
    unit.fault('late-response', { ms: 800 });

    receive('02 00 00 00 01');
    expect(sent).toEqual([reply('82 06', 3)]);
    receive('02 00 00 00 01');
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(800);

    expect(sent).toEqual([reply('82 06', 3), reply('02 01 01', 3)]);
  });

  it('[simulator/01 §1.1] `gone`: answers nothing until `back`', () => {
    const { unit, sent, receive } = memory();
    unit.gone();

    receive('03 00 00 00 01');
    vi.runAllTimers();
    expect(sent).toEqual([]);

    unit.back();
    receive('03 00 00 00 01');
    expect(sent).toEqual([reply('03 02 00 00', 3)]);
  });
});
