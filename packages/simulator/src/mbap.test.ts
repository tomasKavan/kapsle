import { describe, expect, it } from 'vitest';

import { decodeMbap, encodeMbap } from './mbap.js';
import { modbusAddress } from './modbus-address.js';
import { createSlave } from './slave.js';
import { createUnit } from './unit.js';

const bytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.split(' '), (byte) => Number.parseInt(byte, 16));

// The example of the Modbus messaging on TCP/IP guide: read register #5 of unit 0xFF.
const REQUEST = '15 01 00 00 00 06 FF 03 00 04 00 01';

describe('MBAP framing', () => {
  it('[01 §7] the MBAP header and PDU of the Modbus specification are decoded', () => {
    const frame = decodeMbap(bytes(REQUEST));

    expect(frame?.transaction).toBe(0x1501);
    expect(frame?.unit).toBe(0xff);
    expect(frame?.pdu).toEqual(bytes('03 00 04 00 01'));
  });

  it('[01 §7] the MBAP header and PDU of the Modbus specification are encoded', () => {
    const frame = { transaction: 0x1501, unit: 0xff, pdu: bytes('03 00 04 00 01') };

    expect(encodeMbap(frame)).toEqual(bytes(REQUEST));
  });

  it.each([
    ['a protocol id that is not 0', '15 01 00 01 00 06 FF 03 00 04 00 01'],
    ['a length longer than the frame', '15 01 00 00 00 07 FF 03 00 04 00 01'],
    ['a length shorter than the frame', '15 01 00 00 00 05 FF 03 00 04 00 01'],
    ['a cut header', '15 01 00 00 00'],
  ])('[01 §7] %s is not decoded', (_, hex) => {
    expect(decodeMbap(bytes(hex))).toBeUndefined();
  });

  it('[01 §7] the reply echoes the transaction and unit id, length counts what follows', () => {
    const unit = createUnit({
      items: [
        {
          kind: 'word',
          space: 'holding',
          name: 'Register 5',
          address: modbusAddress(4),
          writable: true,
        },
      ],
    });
    const sent: Uint8Array[] = [];
    const slave = createSlave({
      framing: 'mbap',
      units: new Map([[0xff, unit]]),
      wire: { send: (frame) => sent.push(frame), drop: () => undefined },
    });
    unit.set('Register 5', 0x1234);

    slave.receive(bytes(REQUEST));

    // Unit id, function code, byte count and two bytes follow the length: 5. No CRC.
    expect(sent.map((frame) => [...frame])).toEqual([
      [...bytes('15 01 00 00 00 05 FF 03 02 12 34')],
    ]);
  });
});
