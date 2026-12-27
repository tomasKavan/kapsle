/** A Modbus RTU frame without its CRC. */
export interface RtuFrame {
  readonly unit: number;
  /** Function code and data. */
  readonly pdu: Uint8Array;
}

/** The CRC-16 of Modbus over serial line. A frame carries it low byte first. */
export function crc16(bytes: Uint8Array): number {
  throw new Error('NotImplemented', { cause: bytes });
}

/** `undefined`: too short to be a frame, or a wrong CRC. */
export function decodeRtu(frame: Uint8Array): RtuFrame | undefined {
  throw new Error('NotImplemented', { cause: frame });
}

export function encodeRtu(frame: RtuFrame): Uint8Array {
  throw new Error('NotImplemented', { cause: frame });
}
