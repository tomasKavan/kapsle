import { describe, expect, it } from 'vitest';

import { modbusAddress } from './modbus-address.js';
import { crc16, decodeRtu, encodeRtu } from './rtu.js';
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
