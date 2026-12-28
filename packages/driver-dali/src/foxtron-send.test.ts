import { deadlineFrom, millis } from '@kapsle/module-sdk';
import { describe, expect, it, vi } from 'vitest';

import type { DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import { bench, message, onlineBench, rawMessage, type Bench } from './testing/foxtron-fixtures.js';

/** RESET to all gears, sent twice. */
const RESET = DaliFrames.reset({ kind: 'broadcast' });
/** OFF to all gears: `FF 00`, sent once. */
const OFF = DaliFrames.off({ kind: 'broadcast' });
/** A query to gear 12: `19 92`. */
const QUERY: DaliFrame = { addressByte: 0x19, dataByte: 0x92, sendTwice: false };

const SEND = 0x0b;
const SEQUENCE_END = 0x0a;

/** Message 14: our frame was on the bus, nothing answered. */
const confirm = (b: Bench, f: DaliFrame): Promise<void> =>
  b.receive(0x0e, 0x10, f.addressByte, f.dataByte);

const ascii = (bytes: Uint8Array | undefined): string =>
  String.fromCharCode(...(bytes ?? []).slice(1, -1));

describe('dali-foxtron-ASCII framing', () => {
  it('[18 §12] the checksum of the datasheet example is DF, sent and checked', async () => {
    // Data `01 00 10 FF 10`, byte for byte as the datasheet prints the message.
    const example = [
      0x01, 0x30, 0x31, 0x30, 0x30, 0x31, 0x30, 0x46, 0x46, 0x31, 0x30, 0x44, 0x46, 0x17,
    ];
    expect([...message(0x01, 0x00, 0x10, 0xff, 0x10)]).toEqual(example);
    const b = await onlineBench();
    const frame = DaliFrames.goToScene({ kind: 'broadcast' }, 0); // FF 10, as in the example

    const sending = await b.send(frame);
    expect(ascii(b.line.written.at(-1)?.bytes)).toBe('0B0010FF1000D5');
    b.line.feed(rawMessage('0E10FF10D2'));
    await b.advance(0);

    expect(sending.outcome).toMatchObject({ ok: true });
  });

  it('[18 §6] a frame is written as SOH, message 11 in ASCII hex, checksum, ETB', async () => {
    const b = await onlineBench();

    await b.send(QUERY);

    expect([...(b.line.written.at(-1)?.bytes ?? [])]).toEqual([
      ...message(SEND, 0x00, 0x10, 0x19, 0x92, 0x00),
    ]);
  });

  it.each<[string, DaliFrame, boolean, number]>([
    ['neither', OFF, false, 0b00],
    ['`2x` for sendTwice', RESET, false, 0b01],
    ['`S` for more', OFF, true, 0b10],
    ['both', RESET, true, 0b11],
  ])('[18 §12] the parameter of message 11: %s', async (_name, frame, more, parameter) => {
    const b = await onlineBench();

    await b.send(frame, { more });

    expect(b.writtenOfType(SEND)).toEqual([
      [SEND, 0x00, 0x10, frame.addressByte, frame.dataByte, parameter],
    ]);
  });

  it('[18 §6] a message split over chunks is read', async () => {
    const b = await onlineBench();
    const sending = await b.send(OFF);

    for (const byte of message(0x0e, 0x10, 0xff, 0x00)) b.line.feed(Uint8Array.of(byte));
    await b.advance(0);

    expect(sending.outcome).toMatchObject({ ok: true });
    expect(b.traffic).toHaveLength(1);
  });

  it('[18 §6] several messages in one chunk are all read', async () => {
    const b = await onlineBench();

    b.line.feed(
      Uint8Array.from([...message(0x04, 0x10, 0xff, 0x00), ...message(0x04, 0x10, 0x19, 0x92)]),
    );
    await b.advance(0);

    expect(b.traffic.map((t) => t.forward.addressByte)).toEqual([0xff, 0x19]);
  });

  // The right checksum of `0E 10 FF 00` is E2.
  it.each<[string, Uint8Array]>([
    ['a wrong checksum', rawMessage('0E10FF00E3')],
    ['a character that is no hex digit', rawMessage('0E10FG00E2')],
    ['an odd number of characters', rawMessage('0E10FF00E')],
    ['no SOH', message(0x0e, 0x10, 0xff, 0x00).slice(1)],
    ['no ETB', message(0x0e, 0x10, 0xff, 0x00).slice(0, -1)],
    ['fewer data bytes than its bit length', message(0x0e, 0x10, 0xff)],
  ])('[18 §6] a message with %s ends no send and is no traffic', async (_name, bytes) => {
    const b = await onlineBench();
    const sending = await b.send(OFF);

    b.line.feed(bytes);
    await b.advance(0);
    expect(sending.outcome).toBeUndefined();
    expect(b.traffic).toEqual([]);

    // The next good message is read all the same.
    await confirm(b, OFF);
    expect(sending.outcome).toMatchObject({ ok: true });
    expect(b.traffic).toHaveLength(1);
  });
});

describe('dali-foxtron-ASCII sequences', () => {
  it.each<[string, (b: Bench) => Promise<void>]>([
    ['times out', (b) => b.advance(500)],
    ['is unreadable on the bus', (b) => b.receive(0x0e, 0x00)],
    ['meets a full buffer', (b) => b.receive(0x05, 0x04)],
  ])('[18 §12] a sequence cut short, its `more` send %s, writes `0A 00`', async (_name, fail) => {
    const b = await onlineBench();
    const sending = await b.send(DaliFrames.setDtr(7), { more: true });

    await fail(b);

    expect(sending.outcome).toMatchObject({ ok: false });
    expect(b.writtenOfType(SEQUENCE_END)).toEqual([[SEQUENCE_END, 0x00]]);
  });

  /** A `more` frame, confirmed: the converter now holds the sequence. */
  const startSequence = async (b: Bench): Promise<void> => {
    const dtr = DaliFrames.setDtr(7);
    const first = await b.send(dtr, { more: true });
    await confirm(b, dtr);
    expect(first.outcome).toMatchObject({ ok: true });
  };

  it.each<[string, (b: Bench) => Promise<void>]>([
    ['times out', (b) => b.advance(500)],
    ['meets a full buffer', (b) => b.receive(0x05, 0x04)],
    ['meets a checksum error', (b) => b.receive(0x05, 0x05)],
    ['is an invalid command', (b) => b.receive(0x05, 0x06)],
  ])('[18 §6] a sequence whose last frame %s writes `0A 00`', async (_name, fail) => {
    const b = await onlineBench();
    await startSequence(b);
    const last = await b.send(OFF);
    expect(b.writtenOfType(SEQUENCE_END)).toEqual([]);

    await fail(b);

    expect(last.outcome).toMatchObject({ ok: false });
    expect(b.writtenOfType(SEQUENCE_END)).toEqual([[SEQUENCE_END, 0x00]]);
  });

  it('[18 §6] a sequence whose last frame the line does not take writes `0A 00`', async () => {
    const b = await onlineBench();
    await startSequence(b);
    vi.spyOn(b.line, 'write').mockRejectedValueOnce(new Error('the write failed'));

    const last = await b.send(OFF);

    expect(last.outcome).toMatchObject({ ok: false, kind: 'unreachable' });
    expect(b.writtenOfType(SEQUENCE_END)).toEqual([[SEQUENCE_END, 0x00]]);
  });

  it('[18 §6] close() while a `more` send waits writes `0A 00`', async () => {
    const b = await onlineBench();
    await b.send(DaliFrames.setDtr(7), { more: true });

    await b.controller.close();
    await b.advance(0);

    expect(b.writtenOfType(SEQUENCE_END)).toEqual([[SEQUENCE_END, 0x00]]);
  });

  it('[18 §6] close() between the frames of a sequence writes `0A 00`', async () => {
    const b = await onlineBench();
    await startSequence(b);

    await b.controller.close();
    await b.advance(0);

    expect(b.writtenOfType(SEQUENCE_END)).toEqual([[SEQUENCE_END, 0x00]]);
  });

  it('[18 §6] after a complete sequence, a failed frame and close() write no `0A 00`', async () => {
    const b = await onlineBench();
    await startSequence(b);
    await b.send(OFF);
    await confirm(b, OFF);

    const single = await b.send(OFF);
    await b.advance(500);
    await b.controller.close();
    await b.advance(0);

    expect(single.outcome).toMatchObject({ ok: false, kind: 'timeout' });
    expect(b.writtenOfType(SEQUENCE_END)).toEqual([]);
  });

  it('[18 §12] a complete sequence writes no `0A 00`', async () => {
    const b = await onlineBench();
    const dtr = DaliFrames.setDtr(7);

    const first = await b.send(dtr, { more: true });
    await confirm(b, dtr);
    const second = await b.send(OFF);
    await confirm(b, OFF);
    await b.advance(1_000);

    expect(first.outcome).toMatchObject({ ok: true });
    expect(second.outcome).toMatchObject({ ok: true });
    expect(b.writtenOfType(SEQUENCE_END)).toEqual([]);
  });

  it('[18 §12] a failed single frame writes no `0A 00`', async () => {
    const b = await onlineBench();
    const sending = await b.send(OFF);

    await b.advance(1_000);

    expect(sending.outcome).toMatchObject({ ok: false, kind: 'timeout' });
    expect(b.writtenOfType(SEQUENCE_END)).toEqual([]);
  });
});

describe('dali-foxtron-ASCII outcome of a send', () => {
  it('[18 §6.1] with the line not open it is unreachable, at once', async () => {
    const b = await bench();
    b.line.failOpen(1);
    await b.line.open();
    await b.controller.open();

    const sending = await b.send(OFF);

    expect(sending.outcome).toMatchObject({ ok: false, kind: 'unreachable' });
    expect(b.line.written).toEqual([]);
  });

  it('[18 §6.1] when the line does not take the message it is unreachable, at once', async () => {
    const b = await onlineBench();
    vi.spyOn(b.line, 'write').mockRejectedValue(new Error('the port is gone'));

    const sending = await b.send(OFF);

    expect(sending.outcome).toMatchObject({ ok: false, kind: 'unreachable' });
  });

  it('[18 §6.1] message 13 with this frame is a success, of origin self, with the answer', async () => {
    const b = await onlineBench();
    const sending = await b.send(QUERY);

    await b.receive(0x0d, 0x10, 0x19, 0x92, 0x08, 0xff);

    const transaction = {
      forward: QUERY,
      backward: { garbled: false, value: 0xff },
      origin: 'self',
      observedAt: new Date(b.clock.now()),
    };
    expect(sending.outcome).toEqual({ ok: true, result: transaction });
    expect(b.traffic).toEqual([transaction]);
  });

  it('[18 §6.1] message 13 with answer length 0 is a success with a garbled answer', async () => {
    const b = await onlineBench();
    const sending = await b.send(QUERY);

    await b.receive(0x0d, 0x10, 0x19, 0x92, 0x00);

    expect(sending.outcome).toMatchObject({
      ok: true,
      result: { origin: 'self', backward: { garbled: true } },
    });
    expect(b.traffic[0]?.backward?.value).toBeUndefined();
  });

  it('[18 §6.1] message 14 with this frame is a success with no answer', async () => {
    const b = await onlineBench();
    const sending = await b.send(QUERY);

    await confirm(b, QUERY);

    expect(sending.outcome).toMatchObject({
      ok: true,
      result: { forward: QUERY, origin: 'self' },
    });
    expect(b.traffic).toHaveLength(1);
    expect(b.traffic[0]?.backward).toBeUndefined();
  });

  it('[18 §12] observedAt is the time of the injected clock', async () => {
    const b = await onlineBench();
    await b.advance(100);
    const sending = await b.send(OFF);
    await b.advance(50);

    await confirm(b, OFF);
    await b.advance(1_000);
    await b.receive(0x04, 0x10, 0x19, 0x92);

    expect(sending.outcome).toMatchObject({ ok: true, result: { observedAt: new Date(150) } });
    expect(b.traffic.map((t) => t.observedAt)).toEqual([new Date(150), new Date(1_150)]);
  });

  it('[18 §6.1] message 14 with bit length 0 is bus-collision-unresolved', async () => {
    const b = await onlineBench();
    const sending = await b.send(OFF);

    await b.receive(0x0e, 0x00);

    expect(sending.outcome).toMatchObject({
      ok: false,
      kind: 'domain-error',
      domainErrorKind: 'bus-collision-unresolved',
    });
  });

  it.each([
    [4, 'buffer-full'],
    [1, 'controller-error'],
    [2, 'controller-error'],
    [3, 'controller-error'],
    [5, 'controller-error'],
    [6, 'controller-error'],
  ])('[18 §6.1] message 5 with code %d is %s', async (code, domainErrorKind) => {
    const b = await onlineBench();
    const sending = await b.send(OFF);

    await b.receive(0x05, code);

    expect(sending.outcome).toMatchObject({ ok: false, kind: 'domain-error', domainErrorKind });
  });

  it('[18 §6.1] message 5 with code 0 ends nothing', async () => {
    const b = await onlineBench();
    const sending = await b.send(OFF);

    await b.receive(0x05, 0x00);
    expect(sending.outcome).toBeUndefined();

    await confirm(b, OFF);
    expect(sending.outcome).toMatchObject({ ok: true });
  });

  it('[18 §6.1] 500 ms after the write it is a timeout, not before; written once', async () => {
    const b = await onlineBench();
    const sending = await b.send(OFF);

    await b.advance(499);
    expect(sending.outcome).toBeUndefined();
    await b.advance(1);
    expect(sending.outcome).toMatchObject({ ok: false, kind: 'timeout' });

    await b.advance(5_000);
    expect(b.writtenOfType(SEND)).toHaveLength(1);
  });

  it('[18 §6.1] a line that drops while waiting gives a timeout at 500 ms', async () => {
    const b = await onlineBench();
    const sending = await b.send(OFF);

    await b.advance(100);
    b.line.drop();
    await b.advance(399);
    expect(sending.outcome).toBeUndefined();
    await b.advance(1);

    expect(sending.outcome).toMatchObject({ ok: false, kind: 'timeout' });
  });

  it.each([
    ['shorter deadline ends the send earlier', 200, 200],
    ['longer deadline does not extend it', 2_000, 500],
  ])('[18 §6.1] a %s', async (_name, budget, endsAfter) => {
    const b = await onlineBench();
    const sending = await b.send(OFF, { deadline: deadlineFrom(b.clock, millis(budget)) });

    await b.advance(endsAfter - 1);
    expect(sending.outcome).toBeUndefined();
    await b.advance(1);

    expect(sending.outcome).toMatchObject({ ok: false, kind: 'timeout' });
  });
});

describe('dali-foxtron-ASCII traffic and confirmations', () => {
  it.each<[number, number[], object | undefined]>([
    [13, [0x0d, 0x10, 0x19, 0x92, 0x08, 0x05], { garbled: false, value: 5 }],
    [14, [0x0e, 0x10, 0x19, 0x92], undefined],
  ])(
    '[18 §12] message %d of another frame goes to onTraffic as self and the send goes on',
    async (_type, data, backward) => {
      const b = await onlineBench();
      const sending = await b.send(OFF);

      await b.receive(...data);

      expect(sending.outcome).toBeUndefined();
      expect(b.traffic).toHaveLength(1);
      expect(b.traffic[0]).toMatchObject({ forward: QUERY, origin: 'self' });
      expect(b.traffic[0]?.backward).toEqual(backward);

      await confirm(b, OFF);
      expect(sending.outcome).toMatchObject({ ok: true, result: { forward: OFF } });
    },
  );

  it('[18 §12] a late confirmation, with no send waiting, goes to onTraffic as self', async () => {
    const b = await onlineBench();
    const sending = await b.send(OFF);
    await b.advance(500);
    expect(sending.outcome).toMatchObject({ ok: false, kind: 'timeout' });

    await confirm(b, OFF);

    expect(b.traffic).toHaveLength(1);
    expect(b.traffic[0]).toMatchObject({ forward: OFF, origin: 'self' });
  });

  it.each<[string, number[], object | undefined]>([
    ['3 with a value', [0x03, 0x10, 0x19, 0x92, 0x08, 0xff], { garbled: false, value: 0xff }],
    ['3 with answer length 0', [0x03, 0x10, 0x19, 0x92, 0x00], { garbled: true }],
    ['4', [0x04, 0x10, 0x19, 0x92], undefined],
  ])(
    '[18 §12] message %s of another master goes to onTraffic as other',
    async (_name, data, backward) => {
      const b = await onlineBench();

      await b.receive(...data);

      expect(b.traffic).toHaveLength(1);
      expect(b.traffic[0]).toMatchObject({ forward: QUERY, origin: 'other' });
      expect(b.traffic[0]?.backward).toEqual(backward);
    },
  );

  it.each<[string, number, number, boolean]>([
    ['RESET', 0xff, 0x20, true],
    ['level frame', 0xfe, 0x20, false],
    ['SET DTR', 0xa3, 0x20, false],
    ['INITIALISE', 0xa5, 0x00, true],
  ])(
    '[18 §6.1] a received %s has the sendTwice of its command',
    async (_name, addressByte, dataByte, sendTwice) => {
      const b = await onlineBench();

      await b.receive(0x04, 0x10, addressByte, dataByte);

      expect(b.traffic[0]?.forward).toEqual({ addressByte, dataByte, sendTwice });
    },
  );

  it('[18 §6.1] a 2x frame with two confirmations is one transaction', async () => {
    const b = await onlineBench();
    const sending = await b.send(RESET);

    await confirm(b, RESET);
    expect(sending.outcome).toMatchObject({ ok: true });
    await confirm(b, RESET);

    expect(b.traffic).toHaveLength(1);
  });

  it.each([1, 2])(
    '[18 §12] after a 2x frame with %d confirmation(s) the same frame succeeds again',
    async (confirmations) => {
      const b = await onlineBench();
      const first = await b.send(RESET);
      for (let i = 0; i < confirmations; i++) await confirm(b, RESET);

      const second = await b.send(RESET);
      expect(second.outcome).toBeUndefined();
      await confirm(b, RESET);

      expect(first.outcome).toMatchObject({ ok: true });
      expect(second.outcome).toMatchObject({ ok: true });
      expect(b.traffic).toHaveLength(2);
      expect(b.writtenOfType(SEND)).toHaveLength(2);
    },
  );

  it('[18 §6.1] a third equal confirmation of a 2x frame is not dropped', async () => {
    const b = await onlineBench();
    await b.send(RESET);

    await confirm(b, RESET);
    await confirm(b, RESET);
    await confirm(b, RESET);

    expect(b.traffic).toHaveLength(2);
    expect(b.traffic[1]).toMatchObject({ forward: RESET, origin: 'self' });
  });

  it.each([0x04, 0x0e])(
    '[18 §12] a 24-bit frame in message %d does not reach onTraffic',
    async (type) => {
      const b = await onlineBench();
      const sending = await b.send(OFF);

      await b.receive(type, 0x18, 0xff, 0x00, 0x00);

      expect(b.traffic).toEqual([]);
      expect(sending.outcome).toBeUndefined();
      await b.receive(0x04, 0x10, 0x19, 0x92);
      expect(b.traffic).toHaveLength(1);
    },
  );
});
