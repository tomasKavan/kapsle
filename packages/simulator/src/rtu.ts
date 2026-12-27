/** A Modbus RTU frame without its CRC. */
export interface RtuFrame {
  readonly unit: number;
  /** Function code and data. */
  readonly pdu: Uint8Array;
}

/** The CRC-16 of Modbus over serial line. A frame carries it low byte first. */
export function crc16(bytes: Uint8Array): number {
  // Initial value and reflected polynomial: Modbus over serial line V1.02, CRC generation.
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
  }
  return crc;
}

/** `undefined`: too short to be a frame, or a wrong CRC. */
export function decodeRtu(frame: Uint8Array): RtuFrame | undefined {
  // Unit id, function code and CRC: Modbus over serial line V1.02, RTU framing.
  const [unit] = frame;
  if (unit === undefined || frame.length < 4) return undefined;
  // The CRC of a frame together with its own CRC is 0.
  if (crc16(frame) !== 0) return undefined;
  return { unit, pdu: frame.subarray(1, -2) };
}

export function encodeRtu(frame: RtuFrame): Uint8Array {
  const body = Uint8Array.of(frame.unit, ...frame.pdu);
  const crc = crc16(body);
  return Uint8Array.of(...body, crc & 0xff, crc >>> 8);
}
