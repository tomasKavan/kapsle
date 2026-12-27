import { describe, expect, it } from 'vitest';

import { modbusAddress } from './modbus-address.js';
import { crc16, decodeRtu, encodeRtu, rtuFrameLength } from './rtu.js';
import { createSlave } from './slave.js';
import { createUnit } from './unit.js';

const bytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.split(' '), (byte) => Number.parseInt(byte, 16));

describe('RTU framing', () => {
  it('[01 §7] CRC matches the example of the Modbus serial line specification', () => {
    // Modbus over serial line V1.02, CRC generation: the message 02 07 gives 0x1241.
    expect(crc16(bytes('02 07'))).toBe(0x1241);
  });

  it('[01 §7] a frame carries the CRC low byte first', () => {
    expect(encodeRtu({ unit: 0x02, pdu: bytes('07') })).toEqual(bytes('02 07 41 12'));
    expect(encodeRtu({ unit: 0x11, pdu: bytes('03 00 6B 00 03') })).toEqual(
      bytes('11 03 00 6B 00 03 76 87'),
    );
  });

  it('[01 §7] a frame is decoded into unit and PDU', () => {
    const frame = decodeRtu(bytes('11 03 00 6B 00 03 76 87'));

    expect(frame?.unit).toBe(0x11);
    expect(frame?.pdu).toEqual(bytes('03 00 6B 00 03'));
  });

  it.each([
    ['a wrong CRC', bytes('11 03 00 6B 00 03 76 88')],
    ['swapped CRC bytes', bytes('11 03 00 6B 00 03 87 76')],
    ['a frame too short', bytes('11 03')],
    ['nothing', new Uint8Array()],
  ])('[01 §7] %s is not decoded', (_, frame) => {
    expect(decodeRtu(frame)).toBeUndefined();
  });

  it('[01 §7] a request frame is decoded and the reply frame carries a correct CRC', () => {
    const unit = createUnit({
      items: [0x6b, 0x6c, 0x6d].map((address) => ({
        kind: 'word' as const,
        space: 'holding' as const,
        name: `H ${String(address)}`,
        address: modbusAddress(address),
        writable: true,
      })),
    });
    const sent: Uint8Array[] = [];
    const slave = createSlave({
      framing: 'rtu',
      units: new Map([[0x11, unit]]),
      wire: { send: (frame) => sent.push(frame), drop: () => undefined },
    });
    // The register values of the FC 3 example of the Modbus application protocol.
    unit.set('H 107', 0x022b);
    unit.set('H 109', 0x0064);

    slave.receive(bytes('11 03 00 6B 00 03 76 87'));

    expect(sent).toHaveLength(1);
    const reply = sent[0] ?? new Uint8Array();
    expect([...reply.subarray(0, -2)]).toEqual([...bytes('11 03 06 02 2B 00 00 00 64')]);
    const crc = crc16(reply.subarray(0, -2));
    expect([...reply.subarray(-2)]).toEqual([crc & 0xff, crc >> 8]);
  });
});

/** A frame of unit 1 with its right CRC. */
const requestOf = (pdu: string): Uint8Array => encodeRtu({ unit: 1, pdu: bytes(pdu) });

const spoiled = (frame: Uint8Array): Uint8Array =>
  frame.map((byte, index) => (index === frame.length - 1 ? byte ^ 0xff : byte));

/** A write of `data` zero bytes: FC 15 or 16, whose byte count tells the length. */
const multipleWrite = (fn: number, data: number): Uint8Array =>
  encodeRtu({ unit: 1, pdu: Uint8Array.of(fn, 0, 0, 0, 1, data, ...new Uint8Array(data)) });

/** A frame of `length` bytes with a function code of no known layout and a right CRC. */
const unknownOf = (length: number): Uint8Array =>
  encodeRtu({ unit: 1, pdu: Uint8Array.of(0x41, ...new Uint8Array(length - 4)) });

/** The request examples of the Modbus application protocol, §6. */
const REQUESTS = [
  [1, '01 00 13 00 13'],
  [2, '02 00 C4 00 16'],
  [3, '03 00 6B 00 03'],
  [4, '04 00 08 00 01'],
  [5, '05 00 AC FF 00'],
  [6, '06 00 01 00 03'],
  [15, '0F 00 13 00 0A 02 CD 01'],
  [16, '10 00 01 00 02 04 00 0A 01 02'],
] as const;

describe('RTU requests in a byte stream', () => {
  it.each(REQUESTS)('[01 §7] a request of FC %i ends where its layout says', (_, pdu) => {
    const request = requestOf(pdu);

    expect(rtuFrameLength(request)).toBe(request.length);
    expect(rtuFrameLength(Uint8Array.of(...request, ...request))).toBe(request.length);
  });

  it.each(REQUESTS)('[01 §7] a request of FC %i cut short needs more bytes', (_, pdu) => {
    const request = requestOf(pdu);

    for (let length = 0; length < request.length; length += 1) {
      expect(rtuFrameLength(request.subarray(0, length))).toBeUndefined();
    }
  });

  it.each(REQUESTS)('[01 §7] no request of FC %i starts with a wrong CRC', (_, pdu) => {
    expect(rtuFrameLength(spoiled(requestOf(pdu)))).toBe('none');
  });

  it.each([15, 16])('[01 §7] a request of FC %i may be 256 bytes long, not more', (fn) => {
    const longest = multipleWrite(fn, 247);

    expect(longest).toHaveLength(256);
    expect(rtuFrameLength(longest)).toBe(256);
    expect(rtuFrameLength(longest.subarray(0, 255))).toBeUndefined();
    // The byte count alone tells that 257 bytes are too many.
    expect(rtuFrameLength(multipleWrite(fn, 248).subarray(0, 7))).toBe('none');
  });

  it.each([0x00, 0x80, 0xff])('[01 §7] no request has the function code %i', (fn) => {
    expect(rtuFrameLength(Uint8Array.of(1, fn))).toBe('none');
  });

  it.each([
    ['07, the code alone', '07'],
    ['2B', '2B 0E 01 00'],
    ['7F, the highest', '7F 12 34'],
  ])('[01 §7] a request of FC %s ends at the first right CRC', (_, pdu) => {
    const request = requestOf(pdu);

    expect(rtuFrameLength(request.subarray(0, -1))).toBeUndefined();
    expect(rtuFrameLength(request)).toBe(request.length);
    expect(rtuFrameLength(Uint8Array.of(...request, ...request))).toBe(request.length);
  });

  it('[01 §7] another function code has no request without a right CRC in 256 bytes', () => {
    const longest = unknownOf(256);

    expect(rtuFrameLength(longest)).toBe(256);
    expect(rtuFrameLength(longest.subarray(0, 255))).toBeUndefined();
    expect(rtuFrameLength(spoiled(longest))).toBe('none');
    expect(rtuFrameLength(unknownOf(257))).toBe('none');
  });
});
