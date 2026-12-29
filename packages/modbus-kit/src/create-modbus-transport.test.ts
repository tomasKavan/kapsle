import { RejectedPayload } from '@kapsle/driver-kit';
import { FakeLineTransport } from '@kapsle/line-kit/testing';
import { deadlineFrom, millis } from '@kapsle/module-sdk';
import { fakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it, onTestFinished } from 'vitest';

import { createModbusTransport } from './create-modbus-transport.js';
import type { ModbusExceptionKind } from './modbus-exception-kind.js';
import type { ModbusTransportConfig } from './modbus-transport-config.js';
import type { ModbusTransport } from './modbus-transport.js';
import { nominalReadMs } from './nominal-read-ms.js';
import { t35Ms } from './t35-ms.js';

type Kind = 'rtu' | 'tcp';
const KINDS: readonly Kind[] = ['rtu', 'tcp'];

/* Frames, built here so that they share no code with the engine. */

const word = (value: number): number[] => [value >> 8, value & 0xff];

function crc(bytes: readonly number[]): number[] {
  let value = 0xffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xa001 : value >>> 1;
  }
  return [value & 0xff, value >>> 8];
}

interface Frame {
  readonly unit: number;
  readonly pdu: readonly number[];
  /** TCP only; 0 on RTU. */
  readonly tid: number;
}

function encode(kind: Kind, { unit, pdu, tid }: Frame): number[] {
  if (kind === 'tcp') return [...word(tid), 0, 0, ...word(pdu.length + 1), unit, ...pdu];
  return [unit, ...pdu, ...crc([unit, ...pdu])];
}

function decode(kind: Kind, bytes: Uint8Array): Frame {
  const all = [...bytes];
  const frame: Frame =
    kind === 'tcp'
      ? { tid: ((all[0] ?? 0) << 8) | (all[1] ?? 0), unit: all[6] ?? -1, pdu: all.slice(7) }
      : { tid: 0, unit: all[0] ?? -1, pdu: all.slice(1, -2) };
  // Also checks the CRC, or the MBAP header.
  expect(all).toEqual(encode(kind, frame));
  return frame;
}

/** The normal reply to a request PDU; every value read is 0. */
function normalReply(pdu: readonly number[]): number[] {
  const fn = pdu[0] ?? 0;
  const count = ((pdu[3] ?? 0) << 8) | (pdu[4] ?? 0);
  if (fn === 1 || fn === 2) {
    const bytes = Math.ceil(count / 8);
    return [fn, bytes, ...Array<number>(bytes).fill(0)];
  }
  if (fn === 3 || fn === 4) return [fn, count * 2, ...Array<number>(count * 2).fill(0)];
  if (fn === 5 || fn === 6) return [...pdu];
  return pdu.slice(0, 5);
}

const registers = (...values: number[]): number[] => [
  3,
  values.length * 2,
  ...values.flatMap(word),
];

/* The line and the engine. */

/** A line that also keeps the order of its flushes and writes, and can refuse to write. */
class TestLine extends FakeLineTransport {
  readonly order: ('flush' | 'write')[] = [];
  refuseWrites = false;
  /** The next `write` puts its bytes on the line and stays pending; this rejects it. */
  holdWrite = false;
  rejectHeldWrite: (() => void) | undefined;
  /** The next `flush` stays pending; this resolves it. */
  holdFlush = false;
  releaseFlush: (() => void) | undefined;

  override write(bytes: Uint8Array): Promise<void> {
    if (this.refuseWrites) return Promise.reject(new Error('the line did not take it'));
    this.order.push('write');
    const written = super.write(bytes);
    if (!this.holdWrite) return written;
    this.holdWrite = false;
    return new Promise((_resolve, reject) => {
      this.rejectHeldWrite = () => {
        reject(new Error('the line did not take it'));
      };
    });
  }

  override flush(): Promise<void> {
    this.order.push('flush');
    const flushed = super.flush();
    if (!this.holdFlush) return flushed;
    this.holdFlush = false;
    return new Promise((resolve) => {
      this.releaseFlush = resolve;
    });
  }
}

interface Watched<T> {
  done: boolean;
  value?: T;
  error?: unknown;
  /** On the clock. */
  at?: number;
}

interface Options {
  readonly baudRate?: number;
  readonly dataBits?: 7 | 8;
  readonly stopBits?: 1 | 2;
  readonly parity?: 'none' | 'even' | 'odd';
  readonly timeoutMs?: number;
  readonly maxFailures?: number;
  readonly probeMs?: number;
}

function configOf(kind: Kind, options: Options): ModbusTransportConfig {
  if (kind === 'rtu') {
    return { kind: 'modbus-rtu', path: '/dev/fake', baudRate: 19200, ...options };
  }
  const { timeoutMs, maxFailures, probeMs } = options;
  return {
    kind: 'modbus-tcp',
    host: 'fake',
    port: 502,
    ...(timeoutMs !== undefined && { timeoutMs }),
    ...(maxFailures !== undefined && { maxFailures }),
    ...(probeMs !== undefined && { probeMs }),
  };
}

async function setup(kind: Kind = 'rtu', options: Options = {}) {
  const ctx = fakeContext({ start: '2026-01-01T00:00:00Z' });
  const { clock } = ctx;
  const line = new TestLine({ clock });
  const t: ModbusTransport = createModbusTransport(configOf(kind, options), ctx, { line });
  await t.open();
  onTestFinished(() => t.close());

  /** Lets everything that waits for no time happen. */
  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i += 1) await clock.advance(millis(0));
  }

  /** Moves the clock to `time`. */
  async function until(time: number): Promise<void> {
    await settle();
    if (time > clock.now()) await clock.advance(millis(time - clock.now()));
    await settle();
  }

  function watch<T>(pending: Promise<T>): Watched<T> {
    const watched: Watched<T> = { done: false };
    pending.then(
      (value) => Object.assign(watched, { done: true, value, at: clock.now() }),
      (error: unknown) => Object.assign(watched, { done: true, error, at: clock.now() }),
    );
    return watched;
  }

  /** Moves the clock until the request settles, and returns how. */
  async function result<T>(watched: Watched<T>): Promise<T> {
    await settle();
    for (let ms = 0; !watched.done && ms < 10_000; ms += 1) await clock.advance(millis(1));
    expect(watched.done, 'the request settled').toBe(true);
    if (watched.error !== undefined) throw new Error('rejected', { cause: watched.error });
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- set with `done`
    return watched.value as T;
  }

  /** The `index`-th frame on the wire, moving the clock in small steps until it is there. */
  async function sent(index: number): Promise<Frame & { at: number }> {
    await settle();
    for (let step = 0; line.written.length <= index && step < 20_000; step += 1) {
      await clock.advance(millis(0.25));
    }
    const written = line.written[index];
    if (written === undefined) throw new Error(`frame ${String(index)} was never written`);
    return { ...decode(kind, written.bytes), at: written.at };
  }

  /** Feeds a reply to the request `to`. */
  async function answer(
    to: Frame,
    pdu: readonly number[],
    other: Partial<Frame> = {},
  ): Promise<void> {
    line.feed(Uint8Array.from(encode(kind, { unit: to.unit, tid: to.tid, pdu, ...other })));
    await settle();
  }

  /** One request and its reply. */
  async function exchange<T>(request: () => Promise<T>, reply?: readonly number[]): Promise<T> {
    const index = line.written.length;
    const watched = watch(request());
    const frame = await sent(index);
    await answer(frame, reply ?? normalReply(frame.pdu));
    return result(watched);
  }

  /** Gives a request that ends without a reply time for a t3.5 pause, not for a timeout. */
  async function atOnce(watched: Watched<unknown>): Promise<void> {
    await settle();
    for (let step = 0; !watched.done && step < 40; step += 1) await clock.advance(millis(0.25));
  }

  /** One request that nothing answers. */
  async function silence<T>(request: () => Promise<T>): Promise<T> {
    return result(watch(request()));
  }

  const read = (unitId = 1) => t.readHoldingRegisters({ unitId, address: 0, count: 1 });

  return {
    t,
    ctx,
    clock,
    line,
    settle,
    until,
    watch,
    result,
    atOnce,
    sent,
    answer,
    exchange,
    silence,
    read,
  };
}

type Rig = Awaited<ReturnType<typeof setup>>;

const at = { unitId: 1, address: 0 };

/** Every write method. */
const WRITES = [
  ['writeSingleCoil', (t: ModbusTransport) => t.writeSingleCoil({ ...at, value: true })],
  ['writeSingleRegister', (t: ModbusTransport) => t.writeSingleRegister({ ...at, value: 1 })],
  ['writeMultipleCoils', (t: ModbusTransport) => t.writeMultipleCoils({ ...at, values: [true] })],
  [
    'writeMultipleRegisters',
    (t: ModbusTransport) => t.writeMultipleRegisters({ ...at, values: [1] }),
  ],
] as const;

const TIMEOUT = { ok: false, kind: 'timeout' };
const UNREACHABLE = { ok: false, kind: 'unreachable' };

describe('[11 §9] a late reply', () => {
  it.each(KINDS)('[11 §9] %s: a reply after its timeout is not the next answer', async (kind) => {
    const rig = await setup(kind, { timeoutMs: 100 });
    const first = await rig.silence(() => rig.read());
    expect(first).toMatchObject(TIMEOUT);
    const old = await rig.sent(0);
    await rig.answer(old, registers(0x1111));

    const next = rig.watch(rig.read());
    const frame = await rig.sent(1);
    await rig.settle();
    expect(next.done).toBe(false);
    await rig.answer(frame, registers(0x2222));

    expect(await rig.result(next)).toEqual({ ok: true, result: [0x2222] });
  });

  it('[11 §9] tcp: an old reply that arrives while the next request waits is ignored', async () => {
    const rig = await setup('tcp', { timeoutMs: 100 });
    await rig.silence(() => rig.read());
    const old = await rig.sent(0);

    const next = rig.watch(rig.read());
    const frame = await rig.sent(1);
    await rig.answer(old, registers(0x1111));
    expect(next.done).toBe(false);
    await rig.answer(frame, registers(0x2222));

    expect(await rig.result(next)).toEqual({ ok: true, result: [0x2222] });
  });

  it('[11 §9] rtu: the line is flushed before every request', async () => {
    const rig = await setup('rtu');
    for (let i = 0; i < 3; i += 1) await rig.exchange(() => rig.read());
    const watched = rig.watch(rig.t.updateRegister({ ...at, mask: 1, value: 1 }));
    await rig.answer(await rig.sent(3), registers(0));
    const update = await rig.sent(4);
    await rig.answer(update, update.pdu);
    await rig.result(watched);

    const { order } = rig.line;
    expect(order.filter((step) => step === 'write')).toHaveLength(5);
    order.forEach((step, i) => {
      if (step === 'write') expect(order[i - 1], `before write at ${String(i)}`).toBe('flush');
    });
  });

  it.each(KINDS)(
    '[11 §9] %s: half a reply left in the receive buffer does not spoil the next one',
    async (kind) => {
      const rig = await setup(kind, { timeoutMs: 100 });
      await rig.silence(() => rig.read());
      const old = await rig.sent(0);
      const stale = encode(kind, { ...old, pdu: registers(0x1111) });
      rig.line.feed(Uint8Array.from(stale.slice(0, 4)));

      const outcome = await rig.exchange(() => rig.read(), registers(0x2222));

      expect(outcome).toEqual({ ok: true, result: [0x2222] });
    },
  );
});

describe('[11 §9] t3.5 pacing', () => {
  it.each([
    [9600, 38_500 / 9600],
    [19200, 38_500 / 19200],
    [38400, 1.75],
    [115200, 1.75],
  ])('[11 §9] at %i baud consecutive transactions are %f ms apart', async (baudRate, gap) => {
    const rig = await setup('rtu', { baudRate });
    const first = rig.watch(rig.read());
    const second = rig.watch(rig.read());
    const frame = await rig.sent(0);
    await rig.until(frame.at + 20);
    const repliedAt = rig.clock.now();
    await rig.answer(frame, registers(0));
    const next = await rig.sent(1);
    await rig.answer(next, registers(0));
    await rig.result(first);
    await rig.result(second);

    expect(next.at - repliedAt).toBeGreaterThanOrEqual(gap - 1e-6);
    expect(next.at - repliedAt).toBeLessThan(gap + 1);
  });

  it.each([1200, 19200, 38400])(
    '[11 §2] at %i baud the pause is the exported t3.5',
    async (baudRate) => {
      const gap = t35Ms({ kind: 'modbus-rtu', path: '/dev/fake', baudRate });
      const rig = await setup('rtu', { baudRate });
      await rig.exchange(() => rig.read());
      const repliedAt = rig.clock.now();
      const watched = rig.watch(rig.read());
      const next = await rig.sent(1);
      await rig.answer(next, registers(0));
      await rig.result(watched);

      expect(next.at - repliedAt).toBeGreaterThanOrEqual(gap - 1e-6);
      expect(next.at - repliedAt).toBeLessThan(gap + 0.25 + 1e-6);
    },
  );
});

/** The request goes on the wire, gets no reply, and ends `expected` ms later. */
async function expectTimeoutAfter(
  rig: Rig,
  request: () => Promise<unknown>,
  expected: number,
): Promise<void> {
  const index = rig.line.written.length;
  const watched = rig.watch(request());
  const frame = await rig.sent(index);
  await rig.until(frame.at + expected - 1);
  expect(watched.done, `pending 1 ms before ${String(expected)}`).toBe(false);
  await rig.until(frame.at + expected + 1);
  expect(watched.done, `over 1 ms after ${String(expected)}`).toBe(true);
  expect(watched.value).toMatchObject(TIMEOUT);
}

/** 5 × the nominal time + 50 ms (11 §4). */
const rtuTimeout = (bytes: number, bits: number, baudRate: number): number =>
  (5 * bytes * bits * 1000) / baudRate + 50;

describe('[11 §9] default timeout', () => {
  it('[11 §9] rtu: 136 ms for 10 holding registers at 19200 baud, 8N1', async () => {
    const rig = await setup('rtu');

    await expectTimeoutAfter(rig, () => rig.t.readHoldingRegisters({ ...at, count: 10 }), 136);
  });

  // Bytes of the request and of its normal reply, with address and CRC.
  it.each([
    [
      'read 125 holding registers',
      8 + 255,
      (t: ModbusTransport) => t.readHoldingRegisters({ ...at, count: 125 }),
    ],
    [
      'read 125 input registers',
      8 + 255,
      (t: ModbusTransport) => t.readInputRegisters({ ...at, count: 125 }),
    ],
    ['read 2000 coils', 8 + 255, (t: ModbusTransport) => t.readCoils({ ...at, count: 2000 })],
    [
      'read 9 discrete inputs',
      8 + 7,
      (t: ModbusTransport) => t.readDiscreteInputs({ ...at, count: 9 }),
    ],
    [
      'write one register',
      8 + 8,
      (t: ModbusTransport) => t.writeSingleRegister({ ...at, value: 1 }),
    ],
    ['write one coil', 8 + 8, (t: ModbusTransport) => t.writeSingleCoil({ ...at, value: true })],
    [
      'write 123 registers',
      255 + 8,
      (t: ModbusTransport) =>
        t.writeMultipleRegisters({ ...at, values: Array<number>(123).fill(1) }),
    ],
    [
      'write 16 coils',
      11 + 8,
      (t: ModbusTransport) =>
        t.writeMultipleCoils({ ...at, values: Array<boolean>(16).fill(true) }),
    ],
  ] as const)('[11 §9] rtu: %s follows the frame lengths', async (_name, bytes, request) => {
    const rig = await setup('rtu', { baudRate: 1200 });

    await expectTimeoutAfter(rig, () => request(rig.t), rtuTimeout(bytes, 10, 1200));
  });

  it.each([
    [7, 'none', 1, 9],
    [8, 'none', 2, 11],
    [8, 'odd', 1, 11],
    [7, 'even', 1, 10],
    [8, 'even', 2, 12],
  ] as const)(
    '[11 §9] rtu: %i data bits, parity %s, %i stop bits are %i bits a character',
    async (dataBits, parity, stopBits, bits) => {
      const rig = await setup('rtu', { baudRate: 1200, dataBits, parity, stopBits });

      await expectTimeoutAfter(
        rig,
        () => rig.t.readHoldingRegisters({ ...at, count: 10 }),
        rtuTimeout(8 + 25, bits, 1200),
      );
    },
  );

  it.each([
    ['holdingReg', 10, (t: ModbusTransport) => t.readHoldingRegisters({ ...at, count: 10 })],
    ['inputReg', 125, (t: ModbusTransport) => t.readInputRegisters({ ...at, count: 125 })],
    ['coil', 2000, (t: ModbusTransport) => t.readCoils({ ...at, count: 2000 })],
    ['discreteInput', 9, (t: ModbusTransport) => t.readDiscreteInputs({ ...at, count: 9 })],
  ] as const)(
    '[11 §4] rtu: the timeout of a %s read of %i is 5 × the exported nominal time + 50 ms',
    async (type, count, request) => {
      const config = { kind: 'modbus-rtu', path: '/dev/fake', baudRate: 1200 } as const;
      const expected = 5 * nominalReadMs(config, { type, count }) + 50;
      const rig = await setup('rtu', { baudRate: 1200 });

      await expectTimeoutAfter(rig, () => request(rig.t), expected);
    },
  );

  it('[11 §9] tcp: 500 ms', async () => {
    const rig = await setup('tcp');

    await expectTimeoutAfter(rig, () => rig.read(), 500);
  });

  it.each(
    KINDS.flatMap(
      (kind) =>
        [
          [kind, 40],
          [kind, 2000],
        ] as const,
    ),
  )('[11 §4] %s: `timeoutMs` %i replaces the default', async (kind, timeoutMs) => {
    const rig = await setup(kind, { timeoutMs });

    await expectTimeoutAfter(rig, () => rig.read(), timeoutMs);
  });

  it.each(KINDS)('[11 §9] %s: the wait for the mutex does not count', async (kind) => {
    const rig = await setup(kind, { timeoutMs: 100 });
    const first = rig.watch(rig.read());
    const second = rig.watch(rig.read());
    const frame = await rig.sent(0);
    await rig.until(frame.at + 80);
    await rig.answer(frame, registers(1));
    const next = await rig.sent(1);
    await rig.until(next.at + 80);
    expect(second.done).toBe(false);
    await rig.answer(next, registers(2));

    expect(await rig.result(first)).toEqual({ ok: true, result: [1] });
    expect(await rig.result(second)).toEqual({ ok: true, result: [2] });
  });

  it.each([
    ['shorter', 30, 30],
    ['longer', 500, 100],
  ])('[11 §9] a %s `deadline` of %i ms ends the request at %i ms', async (_name, budget, end) => {
    const rig = await setup('tcp', { timeoutMs: 100 });
    const deadline = deadlineFrom(rig.clock, millis(budget));

    await expectTimeoutAfter(rig, () => rig.t.readCoils({ ...at, count: 1, deadline }), end);
  });

  it('[11 §9] updateRegister has one timeout for both requests, rtu: their sum', async () => {
    const rig = await setup('rtu', { baudRate: 1200 });
    const watched = rig.watch(rig.t.updateRegister({ ...at, mask: 1, value: 1 }));
    const readFrame = await rig.sent(0);
    // Longer than the timeout of either request alone.
    await rig.until(readFrame.at + 1000);
    await rig.answer(readFrame, registers(0));
    await rig.sent(1);
    const end = readFrame.at + rtuTimeout(8 + 7 + 8 + 8, 10, 1200);
    await rig.until(end - 1);
    expect(watched.done).toBe(false);
    await rig.until(end + 1);

    expect(watched.value).toMatchObject(TIMEOUT);
  });

  it('[11 §9] updateRegister has one timeout for both requests, tcp', async () => {
    const rig = await setup('tcp', { timeoutMs: 100 });
    const watched = rig.watch(rig.t.updateRegister({ ...at, mask: 1, value: 1 }));
    const readFrame = await rig.sent(0);
    await rig.until(readFrame.at + 60);
    await rig.answer(readFrame, registers(0));
    await rig.sent(1);
    await rig.until(readFrame.at + 101);

    expect(watched.value).toMatchObject(TIMEOUT);
  });
});

/** What the line carries instead of the reply to a read of 2 holding registers. */
const good = registers(1, 2);
const BAD: Record<Kind, readonly (readonly [string, (to: Frame) => number[]])[]> = {
  rtu: [
    ['cut short', (to) => encode('rtu', { ...to, pdu: good }).slice(0, 5)],
    ['of a wrong length', (to) => encode('rtu', { ...to, pdu: registers(1) })],
    [
      'with a wrong CRC',
      (to) => {
        const bytes = encode('rtu', { ...to, pdu: good });
        return [...bytes.slice(0, -1), (bytes.at(-1) ?? 0) ^ 0xff];
      },
    ],
    ['of another unit', (to) => encode('rtu', { ...to, unit: 2, pdu: good })],
    ['of another function code', (to) => encode('rtu', { ...to, pdu: [4, ...good.slice(1)] })],
    ['of garbage', () => [0x55, 0xaa, 0x00, 0xff, 0x13, 0x37, 0x42]],
  ],
  tcp: [
    ['cut short', (to) => encode('tcp', { ...to, pdu: good }).slice(0, 9)],
    ['of a wrong length', (to) => encode('tcp', { ...to, pdu: registers(1) })],
    ['of another transaction id', (to) => encode('tcp', { ...to, tid: to.tid ^ 1, pdu: good })],
    ['of another unit', (to) => encode('tcp', { ...to, unit: 2, pdu: good })],
    ['of another function code', (to) => encode('tcp', { ...to, pdu: [4, ...good.slice(1)] })],
    ['of garbage', () => [0x55, 0xaa, 0x00, 0xff, 0x13, 0x37, 0x42]],
  ],
};

describe.each(KINDS)('[11 §9] a bad reply, %s', (kind) => {
  const request = (rig: Rig) => rig.t.readHoldingRegisters({ ...at, count: 2 });

  it.each(BAD[kind])(
    '[11 §9] a reply %s is a `timeout` at the deadline; the next request succeeds',
    async (_name, bytes) => {
      const rig = await setup(kind, { timeoutMs: 100 });
      const watched = rig.watch(request(rig));
      const frame = await rig.sent(0);
      rig.line.feed(Uint8Array.from(bytes(frame)));
      await rig.until(frame.at + 99);
      expect(watched.done).toBe(false);
      await rig.until(frame.at + 101);
      expect(watched.value).toMatchObject(TIMEOUT);

      expect(await rig.exchange(() => request(rig), good)).toEqual({ ok: true, result: [1, 2] });
    },
  );

  it('[11 §9] a right reply that follows one of another unit in time is the answer', async () => {
    const rig = await setup(kind, { timeoutMs: 100 });
    const watched = rig.watch(request(rig));
    const frame = await rig.sent(0);
    await rig.answer(frame, registers(8, 9), { unit: 2 });
    await rig.until(frame.at + 50);
    expect(watched.done).toBe(false);
    await rig.answer(frame, good);

    expect(await rig.result(watched)).toEqual({ ok: true, result: [1, 2] });
  });
});

describe.each(KINDS)('[11 §9] the line, %s', (kind) => {
  it.each([
    ['a read', (t: ModbusTransport) => t.readHoldingRegisters({ ...at, count: 1 })],
    ...WRITES,
    ['updateRegister', (t: ModbusTransport) => t.updateRegister({ ...at, mask: 1, value: 1 })],
  ] as const)(
    '[11 §9] a line that drops while %s waits gives `timeout` at the deadline',
    async (_name, request) => {
      const rig = await setup(kind, { timeoutMs: 100 });
      const watched = rig.watch<unknown>(request(rig.t));
      const frame = await rig.sent(0);
      rig.line.drop();
      await rig.until(frame.at + 99);
      expect(watched.done).toBe(false);
      await rig.until(frame.at + 101);

      expect(watched.value).toMatchObject(TIMEOUT);
    },
  );

  it('[11 §9] a request while the line is down is `unreachable`, nothing on the wire', async () => {
    const rig = await setup(kind);
    rig.line.drop();
    const watched = rig.watch(rig.read());
    await rig.atOnce(watched);

    expect(watched.value).toMatchObject(UNREACHABLE);
    expect(rig.line.written).toHaveLength(0);
  });

  it('[11 §5] a request the line does not take is `unreachable` at once', async () => {
    const rig = await setup(kind);
    rig.line.refuseWrites = true;
    const watched = rig.watch(rig.t.writeSingleRegister({ ...at, value: 1 }));
    await rig.atOnce(watched);

    expect(watched.value).toMatchObject(UNREACHABLE);
  });

  it('[11 §9] two overlapping calls are never on the wire at once', async () => {
    const rig = await setup(kind, { timeoutMs: 100 });
    const first = rig.watch(rig.read(1));
    const second = rig.watch(rig.t.writeSingleRegister({ unitId: 2, address: 0, value: 5 }));
    const frame = await rig.sent(0);
    await rig.until(frame.at + 50);
    expect(rig.line.written).toHaveLength(1);
    await rig.answer(frame, registers(3));
    const next = await rig.sent(1);
    await rig.answer(next, next.pdu);

    expect(await rig.result(first)).toEqual({ ok: true, result: [3] });
    expect(await rig.result(second)).toEqual({ ok: true, result: 5 });
  });

  it('[11 §9] an elapsed deadline resolves `timeout`', async () => {
    const rig = await setup(kind);
    const deadline = deadlineFrom(rig.clock, millis(10));
    await rig.clock.advance(millis(20));

    expect(await rig.silence(() => rig.t.readCoils({ ...at, count: 1, deadline }))).toMatchObject(
      TIMEOUT,
    );
  });
});

describe.each(KINDS)('[11 §9] no retry, %s', (kind) => {
  /** Drops the line under the request, brings it back and waits a long time. */
  async function loseAndRestore(rig: Rig, watched: Watched<unknown>): Promise<void> {
    rig.line.drop();
    await rig.result(watched);
    rig.line.restore();
    await rig.clock.advance(millis(60_000));
    await rig.settle();
    expect(watched.value).toMatchObject(TIMEOUT);
  }

  it.each([
    ['a read', (t: ModbusTransport) => t.readHoldingRegisters({ ...at, count: 1 })],
    ...WRITES,
  ] as const)('[11 §9] %s that fails is on the wire once', async (_name, request) => {
    const rig = await setup(kind, { timeoutMs: 100 });
    const watched = rig.watch<unknown>(request(rig.t));
    await rig.sent(0);

    await loseAndRestore(rig, watched);

    expect(rig.line.written).toHaveLength(1);
  });

  it('[11 §9] updateRegister whose read fails sends the read once', async () => {
    const rig = await setup(kind, { timeoutMs: 100 });
    const watched = rig.watch(rig.t.updateRegister({ ...at, mask: 1, value: 1 }));
    await rig.sent(0);

    await loseAndRestore(rig, watched);

    expect(rig.line.written).toHaveLength(1);
  });

  it('[11 §9] updateRegister whose write fails sends the write once', async () => {
    const rig = await setup(kind, { timeoutMs: 100 });
    const watched = rig.watch(rig.t.updateRegister({ ...at, mask: 1, value: 1 }));
    await rig.answer(await rig.sent(0), registers(0));
    await rig.sent(1);

    await loseAndRestore(rig, watched);

    expect(rig.line.written).toHaveLength(2);
  });
});

describe.each(KINDS)('[11 §9] updateRegister, %s', (kind) => {
  it('[11 §9] keeps the bits outside `mask` and returns the written value', async () => {
    const rig = await setup(kind);
    const watched = rig.watch(rig.t.updateRegister({ ...at, mask: 0b0110, value: 0b0101 }));
    const readFrame = await rig.sent(0);
    expect(readFrame.pdu).toEqual([3, 0, 0, 0, 1]);
    await rig.answer(readFrame, registers(0b1010));
    const writeFrame = await rig.sent(1);
    expect(writeFrame.pdu).toEqual([6, 0, 0, 0, 0b1100]);
    await rig.answer(writeFrame, writeFrame.pdu);

    expect(await rig.result(watched)).toEqual({ ok: true, result: 0b1100 });
  });

  it('[11 §9] no other call runs between its read and its write', async () => {
    const rig = await setup(kind);
    const update = rig.watch(rig.t.updateRegister({ ...at, mask: 1, value: 1 }));
    const other = rig.watch(rig.t.writeSingleRegister({ ...at, value: 8 }));
    await rig.answer(await rig.sent(0), registers(0));
    const second = await rig.sent(1);
    expect(second.pdu).toEqual([6, 0, 0, 0, 1]);
    await rig.answer(second, second.pdu);
    const third = await rig.sent(2);
    expect(third.pdu).toEqual([6, 0, 0, 0, 8]);
    await rig.answer(third, third.pdu);

    expect(await rig.result(update)).toEqual({ ok: true, result: 1 });
    expect(await rig.result(other)).toEqual({ ok: true, result: 8 });
  });
});

/** The exception codes of the Modbus application protocol §7. */
const EXCEPTIONS: readonly (readonly [number, ModbusExceptionKind])[] = [
  [1, 'illegal-function'],
  [2, 'illegal-data-address'],
  [3, 'illegal-data-value'],
  [4, 'slave-device-failure'],
  [5, 'acknowledge'],
  [6, 'slave-device-busy'],
  [7, 'negative-acknowledge'],
  [8, 'memory-parity-error'],
  [10, 'gateway-path-unavailable'],
  [11, 'gateway-target-device-failed-to-respond'],
  [9, 'unknown-exception'],
  [12, 'unknown-exception'],
  [200, 'unknown-exception'],
];

const exceptionOf = (domainErrorKind: ModbusExceptionKind, code: number) => ({
  ok: false,
  kind: 'domain-error',
  domainErrorKind,
  info: { code },
});

describe.each(KINDS)('[11 §9] exceptions, %s', (kind) => {
  it.each(EXCEPTIONS)('[11 §9] code %i is `%s`', async (code, name) => {
    const rig = await setup(kind);

    const outcome = await rig.exchange(() => rig.read(), [0x83, code]);

    expect(outcome).toMatchObject(exceptionOf(name, code));
  });
});

describe.each(KINDS)('[11 §4] each method on the wire, %s', (kind) => {
  const coils = [true, false, true, true, false, false, true, true, true, false];

  it.each([
    [
      'readCoils',
      (t: ModbusTransport) => t.readCoils({ unitId: 7, address: 0x13, count: 10 }),
      [1, 0, 0x13, 0, 10],
      [1, 2, 0x4d, 0x02],
      [true, false, true, true, false, false, true, false, false, true],
    ],
    [
      'readDiscreteInputs',
      (t: ModbusTransport) => t.readDiscreteInputs({ unitId: 7, address: 0, count: 3 }),
      [2, 0, 0, 0, 3],
      [2, 1, 0b101],
      [true, false, true],
    ],
    [
      'readHoldingRegisters',
      (t: ModbusTransport) => t.readHoldingRegisters({ unitId: 7, address: 0x0102, count: 2 }),
      [3, 1, 2, 0, 2],
      [3, 4, 0x12, 0x34, 0xff, 0xff],
      [0x1234, 0xffff],
    ],
    [
      'readInputRegisters',
      (t: ModbusTransport) => t.readInputRegisters({ unitId: 7, address: 0, count: 1 }),
      [4, 0, 0, 0, 1],
      [4, 2, 0x80, 0],
      [0x8000],
    ],
    [
      'writeSingleCoil on',
      (t: ModbusTransport) => t.writeSingleCoil({ unitId: 7, address: 7, value: true }),
      [5, 0, 7, 0xff, 0],
      [5, 0, 7, 0xff, 0],
      true,
    ],
    [
      'writeSingleCoil off',
      (t: ModbusTransport) => t.writeSingleCoil({ unitId: 7, address: 7, value: false }),
      [5, 0, 7, 0, 0],
      [5, 0, 7, 0, 0],
      false,
    ],
    [
      'writeSingleRegister',
      (t: ModbusTransport) => t.writeSingleRegister({ unitId: 7, address: 7, value: 0xabcd }),
      [6, 0, 7, 0xab, 0xcd],
      [6, 0, 7, 0xab, 0xcd],
      0xabcd,
    ],
    [
      'writeMultipleCoils',
      (t: ModbusTransport) => t.writeMultipleCoils({ unitId: 7, address: 0x13, values: coils }),
      [15, 0, 0x13, 0, 10, 2, 0xcd, 0x01],
      [15, 0, 0x13, 0, 10],
      undefined,
    ],
    [
      'writeMultipleRegisters',
      (t: ModbusTransport) =>
        t.writeMultipleRegisters({ unitId: 7, address: 1, values: [10, 258] }),
      [16, 0, 1, 0, 2, 4, 0, 10, 1, 2],
      [16, 0, 1, 0, 2],
      undefined,
    ],
  ] as const)('[11 §4] %s', async (_name, request, pdu, reply, expected) => {
    const rig = await setup(kind);
    const watched = rig.watch<unknown>(request(rig.t));
    const frame = await rig.sent(0);
    expect(frame).toMatchObject({ unit: 7, pdu });
    await rig.answer(frame, reply);

    expect(await rig.result(watched)).toEqual({ ok: true, result: expected });
  });

  it('[11 §4] a single write returns the value the slave echoed', async () => {
    const rig = await setup(kind);

    const outcome = await rig.exchange(
      () => rig.t.writeSingleRegister({ ...at, value: 100 }),
      [6, 0, 0, 0, 99],
    );

    expect(outcome).toEqual({ ok: true, result: 99 });
  });
});

const unit = (state: string, consecutiveFailures: number) => ({ state, consecutiveFailures });

describe('[11 §9] breaker and health', () => {
  /** Two requests without a reply: the default breaker opens. */
  async function goOffline(rig: Rig, unitId: number): Promise<void> {
    for (let i = 0; i < 2; i += 1) await rig.silence(() => rig.read(unitId));
  }

  it.each(KINDS)('[11 §9] %s: a silent unit does not affect another', async (kind) => {
    const rig = await setup(kind);
    await goOffline(rig, 4);

    expect(await rig.exchange(() => rig.read(3), registers(6))).toEqual({ ok: true, result: [6] });
    expect(rig.t.health(3)).toMatchObject(unit('online', 0));
    expect(rig.t.health(4)).toMatchObject(unit('offline', 2));
  });

  it.each(KINDS)(
    '[11 §4] %s: offline after 2 failures, then `unreachable` with nothing on the wire',
    async (kind) => {
      const rig = await setup(kind);
      await goOffline(rig, 1);
      const watched = rig.watch(rig.read());
      await rig.atOnce(watched);

      expect(watched.value).toMatchObject(UNREACHABLE);
      expect(rig.line.written).toHaveLength(2);
    },
  );

  it('[11 §4] one probe after 5 s; success gives `online`', async () => {
    const rig = await setup();
    await rig.silence(() => rig.read());
    const last = rig.watch(rig.read());
    await rig.result(last);
    const failedAt = last.at ?? 0;

    await rig.until(failedAt + 4999);
    expect(await rig.silence(() => rig.read())).toMatchObject(UNREACHABLE);
    expect(rig.line.written).toHaveLength(2);
    await rig.until(failedAt + 5000);
    const outcome = await rig.exchange(() => rig.read(), registers(1));

    expect(outcome).toEqual({ ok: true, result: [1] });
    expect(rig.t.health(1)).toMatchObject(unit('online', 0));
  });

  it('[11 §4] a failed probe leaves the unit offline for another 5 s', async () => {
    const rig = await setup();
    await goOffline(rig, 1);
    await rig.clock.advance(millis(5000));
    await rig.silence(() => rig.read());
    expect(rig.line.written).toHaveLength(3);
    expect(rig.t.health(1)).toMatchObject(unit('offline', 3));

    expect(await rig.silence(() => rig.read())).toMatchObject(UNREACHABLE);
  });

  it('[11 §9] a unit is unknown, online, degraded, offline, probing', async () => {
    const rig = await setup();
    const none = { state: 'unknown', consecutiveFailures: 0, lastSuccessAt: null };
    expect(rig.t.health(1)).toEqual(none);
    await rig.exchange(() => rig.read());
    expect(rig.t.health(1)).toMatchObject(unit('online', 0));
    await rig.silence(() => rig.read());
    expect(rig.t.health(1)).toMatchObject(unit('degraded', 1));
    await rig.silence(() => rig.read());
    expect(rig.t.health(1)).toMatchObject(unit('offline', 2));
    await rig.clock.advance(millis(5000));

    const index = rig.line.written.length;
    const probe = rig.watch(rig.read());
    const frame = await rig.sent(index);
    expect(rig.t.health(1).state).toBe('probing');
    expect(rig.t.health().state).toBe('offline');
    await rig.answer(frame, registers(0));
    await rig.result(probe);

    expect(rig.t.health(1)).toMatchObject(unit('online', 0));
  });

  it('[11 §9] the line follows the mix of its units', async () => {
    const rig = await setup();
    const line = () => rig.t.health().state;
    expect(line()).toBe('unknown');
    await rig.exchange(() => rig.read(1));
    expect(line()).toBe('online');
    await rig.exchange(() => rig.read(2));
    expect(line()).toBe('online');
    await rig.silence(() => rig.read(1));
    expect(line()).toBe('degraded');
    await rig.silence(() => rig.read(1));
    expect(line()).toBe('degraded');
    await rig.silence(() => rig.read(2));
    expect(line()).toBe('degraded');
    await rig.silence(() => rig.read(2));
    expect(line()).toBe('offline');
  });

  it('[11 §9] a line whose only unit is degraded is degraded', async () => {
    const rig = await setup();

    await rig.silence(() => rig.read(1));

    expect(rig.t.health().state).toBe('degraded');
  });

  it('[11 §4] the line counts failures of any unit and keeps the latest success', async () => {
    const rig = await setup();
    expect(rig.t.health()).toMatchObject({ consecutiveFailures: 0, lastSuccessAt: null });
    rig.ctx.calendar.set('2030-05-05T00:00:00Z');
    await rig.exchange(() => rig.read(1));
    const first = rig.t.health(1).lastSuccessAt;
    expect(first?.getUTCFullYear()).toBe(2030);
    expect(rig.t.health().lastSuccessAt).toEqual(first);

    await rig.silence(() => rig.read(1));
    await rig.silence(() => rig.read(2));
    expect(rig.t.health().consecutiveFailures).toBe(2);
    expect(rig.t.health().lastSuccessAt).toEqual(first);
    await rig.clock.advance(millis(1000));
    await rig.exchange(() => rig.read(3));

    expect(rig.t.health().consecutiveFailures).toBe(0);
    expect(rig.t.health().lastSuccessAt).toEqual(rig.t.health(3).lastSuccessAt);
    expect(rig.t.health().lastSuccessAt?.getTime()).toBeGreaterThan(first?.getTime() ?? Infinity);
  });

  it('[11 §9] an exception is an answer', async () => {
    const rig = await setup();
    await rig.silence(() => rig.read());

    for (let i = 0; i < 2; i += 1) await rig.exchange(() => rig.read(), [0x83, 2]);

    expect(rig.t.health(1)).toMatchObject(unit('online', 0));
    expect(rig.t.health(1).lastSuccessAt).not.toBeNull();
  });

  it.each([
    [10, 'gateway-path-unavailable'],
    [11, 'gateway-target-device-failed-to-respond'],
  ] as const)(
    '[11 §9] exception %i, `%s`, is no answer, and the caller gets it',
    async (code, name) => {
      const rig = await setup();

      expect(await rig.exchange(() => rig.read(), [0x83, code])).toMatchObject(
        exceptionOf(name, code),
      );
      expect(rig.t.health(1)).toMatchObject(unit('degraded', 1));
      await rig.exchange(() => rig.read(), [0x83, code]);

      expect(rig.t.health(1)).toMatchObject(unit('offline', 2));
    },
  );

  it('[11 §9] a request refused because the unit is offline changes no health', async () => {
    const rig = await setup();
    await goOffline(rig, 1);
    const health = [rig.t.health(1), rig.t.health()];

    await rig.silence(() => rig.read());

    expect([rig.t.health(1), rig.t.health()]).toEqual(health);
  });

  it.each(KINDS)(
    '[11 §9] %s: a deadline that passes in the wait for the mutex changes no health',
    async (kind) => {
      const rig = await setup(kind, { timeoutMs: 100 });
      const first = rig.watch(rig.read(1));
      const deadline = deadlineFrom(rig.clock, millis(20));
      const second = rig.watch(
        rig.t.readHoldingRegisters({ unitId: 2, address: 0, count: 1, deadline }),
      );
      const frame = await rig.sent(0);
      await rig.until(21);
      expect(second.value).toMatchObject(TIMEOUT);
      await rig.answer(frame, registers(0));
      await rig.result(first);
      await rig.clock.advance(millis(1000));

      expect(rig.line.written).toHaveLength(1);
      expect(rig.t.health(2).state).toBe('unknown');
      expect(rig.t.health()).toMatchObject(unit('online', 0));
    },
  );

  it('[11 §9] `maxFailures` and `probeMs` of the config replace the defaults', async () => {
    const rig = await setup('rtu', { maxFailures: 3, probeMs: 100 });
    await goOffline(rig, 1);
    expect(rig.t.health(1)).toMatchObject(unit('degraded', 2));
    const third = rig.watch(rig.read());
    await rig.result(third);
    expect(rig.t.health(1)).toMatchObject(unit('offline', 3));
    const failedAt = third.at ?? 0;

    await rig.until(failedAt + 99);
    expect(await rig.silence(() => rig.read())).toMatchObject(UNREACHABLE);
    await rig.until(failedAt + 100);

    expect(await rig.exchange(() => rig.read())).toMatchObject({ ok: true });
  });
});

type Request = (t: ModbusTransport) => Promise<unknown>;

const many = <T>(length: number, value: T): T[] => Array<T>(length).fill(value);

/** A request at each bound of 11 §4. */
const AT_BOUND: readonly (readonly [string, Request])[] = [
  ['unitId 0', (t) => t.readHoldingRegisters({ unitId: 0, address: 0, count: 1 })],
  ['unitId 255', (t) => t.readHoldingRegisters({ unitId: 255, address: 0, count: 1 })],
  ['address 65535', (t) => t.readHoldingRegisters({ ...at, address: 65535, count: 1 })],
  ['1 coil', (t) => t.readCoils({ ...at, count: 1 })],
  ['2000 coils', (t) => t.readCoils({ ...at, count: 2000 })],
  ['2000 discrete inputs', (t) => t.readDiscreteInputs({ ...at, count: 2000 })],
  ['125 holding registers', (t) => t.readHoldingRegisters({ ...at, count: 125 })],
  ['125 input registers', (t) => t.readInputRegisters({ ...at, count: 125 })],
  ['1 value', (t) => t.writeMultipleRegisters({ ...at, values: [1] })],
  ['1968 coil values', (t) => t.writeMultipleCoils({ ...at, values: many(1968, true) })],
  ['123 register values', (t) => t.writeMultipleRegisters({ ...at, values: many(123, 1) })],
  ['address + count 65536', (t) => t.readHoldingRegisters({ ...at, address: 65411, count: 125 })],
  ['value 0', (t) => t.writeSingleRegister({ ...at, value: 0 })],
  ['value 65535', (t) => t.writeSingleRegister({ ...at, value: 65535 })],
  ['values 0 and 65535', (t) => t.writeMultipleRegisters({ ...at, values: [0, 65535] })],
];

/** One step outside each bound; all but the first two name unit 1. */
const OUTSIDE: readonly (readonly [string, Request])[] = [
  ['unitId -1', (t) => t.writeSingleRegister({ ...at, unitId: -1, value: 1 })],
  ['unitId 256', (t) => t.writeSingleRegister({ ...at, unitId: 256, value: 1 })],
  ['address -1', (t) => t.writeSingleRegister({ ...at, address: -1, value: 1 })],
  ['address 65536', (t) => t.writeSingleRegister({ ...at, address: 65536, value: 1 })],
  ['address 0.5', (t) => t.writeSingleRegister({ ...at, address: 0.5, value: 1 })],
  ['count 0', (t) => t.readCoils({ ...at, count: 0 })],
  ['2001 coils', (t) => t.readCoils({ ...at, count: 2001 })],
  ['2001 discrete inputs', (t) => t.readDiscreteInputs({ ...at, count: 2001 })],
  ['126 holding registers', (t) => t.readHoldingRegisters({ ...at, count: 126 })],
  ['126 input registers', (t) => t.readInputRegisters({ ...at, count: 126 })],
  ['count 1.5', (t) => t.readHoldingRegisters({ ...at, count: 1.5 })],
  ['no coil values', (t) => t.writeMultipleCoils({ ...at, values: [] })],
  ['1969 coil values', (t) => t.writeMultipleCoils({ ...at, values: many(1969, true) })],
  ['no register values', (t) => t.writeMultipleRegisters({ ...at, values: [] })],
  ['124 register values', (t) => t.writeMultipleRegisters({ ...at, values: many(124, 1) })],
  ['address + count 65537', (t) => t.readHoldingRegisters({ ...at, address: 65535, count: 2 })],
  ['value -1', (t) => t.writeSingleRegister({ ...at, value: -1 })],
  ['value 65536', (t) => t.writeSingleRegister({ ...at, value: 65536 })],
  ['one of values 65536', (t) => t.writeMultipleRegisters({ ...at, values: [1, 65536] })],
  ['mask -1', (t) => t.updateRegister({ ...at, mask: -1, value: 1 })],
  ['mask 65536', (t) => t.updateRegister({ ...at, mask: 65536, value: 1 })],
  ['updateRegister value 65536', (t) => t.updateRegister({ ...at, mask: 1, value: 65536 })],
];

describe.each(KINDS)('[11 §9] limits, %s', (kind) => {
  it.each(AT_BOUND)('[11 §9] %s is sent', async (_name, request) => {
    const rig = await setup(kind);

    expect(await rig.exchange(() => request(rig.t))).toMatchObject({ ok: true });
    expect(rig.line.written).toHaveLength(1);
  });

  it('[11 §9] one step outside rejects with `RejectedPayload`, nothing sent', async () => {
    const rig = await setup(kind);

    for (const [name, request] of OUTSIDE) {
      await expect(request(rig.t), name).rejects.toBeInstanceOf(RejectedPayload);
    }
    await rig.settle();

    expect(rig.line.written).toHaveLength(0);
    expect(rig.t.health()).toMatchObject(unit('unknown', 0));
    expect(rig.t.health(1)).toMatchObject(unit('unknown', 0));
  });

  it('[11 §9] also for an offline unit, and its health stays', async () => {
    const rig = await setup(kind);
    for (let i = 0; i < 2; i += 1) await rig.silence(() => rig.read());
    const health = [rig.t.health(1), rig.t.health()];

    for (const [name, request] of OUTSIDE.slice(2)) {
      await expect(request(rig.t), name).rejects.toBeInstanceOf(RejectedPayload);
    }

    expect(rig.line.written).toHaveLength(2);
    expect([rig.t.health(1), rig.t.health()]).toEqual(health);
  });
});

describe('[11 §4] the line that the config builds', () => {
  // Without `deps.line`. Nothing is opened before `open()`, so no case here touches a port or socket.
  const build = (config: ModbusTransportConfig) => createModbusTransport(config, fakeContext());
  const tcp = { kind: 'modbus-tcp', host: '192.0.2.1', port: 502 } as const;
  const rtu = { kind: 'modbus-rtu', path: '/dev/ttyUSB0', baudRate: 9600 } as const;

  it.each<[string, ModbusTransportConfig]>([
    ['tcp', tcp],
    ['rtu with the default character format', rtu],
    ['rtu with its own character format', { ...rtu, dataBits: 7, stopBits: 2, parity: 'even' }],
  ])('[11 §4] %s is built and not yet opened', (_name, config) => {
    expect(build(config).health()).toEqual({
      state: 'unknown',
      consecutiveFailures: 0,
      lastSuccessAt: null,
    });
  });

  it.each<[string, ModbusTransportConfig]>([
    ['an empty `host`', { ...tcp, host: '' }],
    ['a `port` of 0', { ...tcp, port: 0 }],
    ['a `port` of 65536', { ...tcp, port: 65536 }],
    ['an empty `path`', { ...rtu, path: '' }],
  ])('[13 §7] %s is rejected at construction', (_name, config) => {
    expect(() => build(config)).toThrow(/`(host|port|path)`/);
  });
});

/** A request that ended before it reached the wire: nothing sent, nothing recorded (11 §4). */
function expectNeverSent(rig: Rig, unitId: number, written: number): void {
  expect(rig.line.written).toHaveLength(written);
  expect(rig.t.health(unitId)).toMatchObject(unit('unknown', 0));
}

describe('[11 §9] a deadline that passes before the request is on the wire', () => {
  it('[11 §9] rtu: in the t3.5 pause it is a `timeout`, nothing sent, no health change', async () => {
    // At 1200 baud the pause is 32 ms.
    const rig = await setup('rtu', { baudRate: 1200 });
    await rig.exchange(() => rig.read(1));
    const deadline = deadlineFrom(rig.clock, millis(10));

    const outcome = await rig.silence(() =>
      rig.t.readHoldingRegisters({ unitId: 2, address: 0, count: 1, deadline }),
    );
    await rig.clock.advance(millis(1000));

    expect(outcome).toMatchObject(TIMEOUT);
    expectNeverSent(rig, 2, 1);
    expect(rig.t.health()).toMatchObject(unit('online', 0));
    expect(await rig.exchange(() => rig.read(2))).toMatchObject({ ok: true });
  });

  it('[11 §9] rtu: during the flush it is a `timeout`, nothing sent, no health change', async () => {
    const rig = await setup('rtu');
    rig.line.holdFlush = true;
    const deadline = deadlineFrom(rig.clock, millis(10));
    const watched = rig.watch(rig.t.readHoldingRegisters({ ...at, count: 1, deadline }));

    await rig.until(11);
    expect(watched.value).toMatchObject(TIMEOUT);
    expect(rig.line.releaseFlush, 'the flush was asked for').toBeDefined();
    rig.line.releaseFlush?.();
    await rig.clock.advance(millis(1000));

    expectNeverSent(rig, 1, 0);
    expect(rig.t.health()).toMatchObject(unit('unknown', 0));
    expect(await rig.exchange(() => rig.read())).toMatchObject({ ok: true });
  });
});

describe.each(KINDS)('[11 §5] a write that rejects late, %s', (kind) => {
  it('[11 §5] after its request ended it does not touch the next request', async () => {
    const rig = await setup(kind, { timeoutMs: 100 });
    rig.line.holdWrite = true;
    expect(await rig.silence(() => rig.read())).toMatchObject(TIMEOUT);

    const next = rig.watch(rig.read());
    const frame = await rig.sent(1);
    expect(rig.line.rejectHeldWrite, 'the first write is still pending').toBeDefined();
    rig.line.rejectHeldWrite?.();
    await rig.settle();
    expect(next.done).toBe(false);
    await rig.answer(frame, registers(7));

    expect(await rig.result(next)).toEqual({ ok: true, result: [7] });
  });
});
