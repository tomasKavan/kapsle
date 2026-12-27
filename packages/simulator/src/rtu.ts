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

// Modbus over serial line V1.02, RTU framing: unit id, function code and CRC at least; 256 at most.
const MIN_BYTES = 4;
const MAX_BYTES = 256;

/**
 * The length of the request a byte stream starts with, its CRC checked. A pty keeps no silent
 * gaps, so the end comes from the content. `undefined`: more bytes are needed; `'none'`: no
 * request starts here.
 */
export function rtuFrameLength(stream: Uint8Array): number | 'none' | undefined {
  const fn = stream[1];
  if (fn === undefined) return undefined;
  // Never a request's function code (Modbus application protocol V1.1b3 §4.1): resyncs sooner.
  if (fn === 0 || fn >= 0x80) return 'none';
  // Request layouts: Modbus application protocol V1.1b3 §6.
  if (fn <= 6) return checked(stream, 8);
  if (fn === 15 || fn === 16) {
    const count = stream[6];
    return count === undefined ? undefined : checked(stream, 9 + count);
  }
  // Another function code: the layout is unknown, so the first right CRC ends the frame.
  for (let length = MIN_BYTES; length <= Math.min(stream.length, MAX_BYTES); length += 1) {
    if (crc16(stream.subarray(0, length)) === 0) return length;
  }
  return stream.length < MAX_BYTES ? undefined : 'none';
}

function checked(stream: Uint8Array, length: number): number | 'none' | undefined {
  if (length > MAX_BYTES) return 'none';
  if (stream.length < length) return undefined;
  // The CRC of a frame together with its own CRC is 0.
  return crc16(stream.subarray(0, length)) === 0 ? length : 'none';
}

/** `undefined`: too short to be a frame, or a wrong CRC. */
export function decodeRtu(frame: Uint8Array): RtuFrame | undefined {
  const [unit] = frame;
  if (unit === undefined || frame.length < MIN_BYTES) return undefined;
  if (crc16(frame) !== 0) return undefined;
  return { unit, pdu: frame.subarray(1, -2) };
}

export function encodeRtu(frame: RtuFrame): Uint8Array {
  const body = Uint8Array.of(frame.unit, ...frame.pdu);
  const crc = crc16(body);
  return Uint8Array.of(...body, crc & 0xff, crc >>> 8);
}
