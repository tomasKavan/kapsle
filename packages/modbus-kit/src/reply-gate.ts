import crc16 from 'modbus-serial/utils/crc16.js';

/** What the reply to the request on the wire must look like. */
export interface ExpectedReply {
  readonly unitId: number;
  readonly functionCode: number;
  /** Bytes of the normal reply as an RTU frame. */
  readonly length: number;
}

// Modbus over serial line §2.5.1: unit id, at most 253 bytes of PDU, CRC.
const MAX_RTU_FRAME = 256;
// Unit id, function code, exception code, CRC.
const EXCEPTION_FRAME = 5;
const EXCEPTION_FLAG = 0x80;
// Modbus TCP: transaction id, protocol id (0), then the length of what follows.
const MBAP_PREFIX = 6;
const MAX_MBAP_LENGTH = 254;

/** What was asked for by a request, given as an RTU frame. */
export function expectedReply(request: Buffer): ExpectedReply {
  const unitId = request.readUInt8(0);
  const functionCode = request.readUInt8(1);
  return { unitId, functionCode, length: replyLength(request) };
}

function replyLength(request: Buffer): number {
  switch (request.readUInt8(1)) {
    case 1:
    case 2:
      return 5 + Math.ceil(request.readUInt16BE(4) / 8);
    case 3:
    case 4:
      return 5 + 2 * request.readUInt16BE(4);
    default:
      // FC 5, 6, 15 and 16 answer with an address and a value or count.
      return 8;
  }
}

/** Unit id, function code and length of 11 §2; `frame` is unit id and PDU. */
function matches(frame: Buffer, expected: ExpectedReply): boolean {
  if (frame.length < 3 || frame.readUInt8(0) !== expected.unitId) return false;
  const functionCode = frame.readUInt8(1);
  if (functionCode === (expected.functionCode | EXCEPTION_FLAG)) return frame.length === 3;
  if (functionCode !== expected.functionCode || frame.length !== expected.length - 2) return false;
  // A read also says how many bytes of data follow.
  return functionCode > 4 || frame.readUInt8(2) === expected.length - 5;
}

/** `frame` (unit id and PDU) with its CRC. */
function withCrc(frame: Buffer): Buffer {
  const whole = Buffer.alloc(frame.length + 2);
  frame.copy(whole);
  whole.writeUInt16LE(crc16(frame), frame.length);
  return whole;
}

/** What is found in the receive buffer, and what of it may still become a reply. */
export interface Gated {
  /** An RTU frame. */
  readonly reply?: Buffer;
  readonly rest: Buffer;
}

/** RTU has no frame boundaries here, so the reply is looked for at every offset. */
export function findRtuReply(buffer: Buffer, expected: ExpectedReply): Gated {
  for (let start = 0; start + EXCEPTION_FRAME <= buffer.length; start += 1) {
    for (const length of [expected.length, EXCEPTION_FRAME]) {
      if (start + length > buffer.length) continue;
      const body = buffer.subarray(start, start + length - 2);
      if (!matches(body, expected)) continue;
      if (crc16(body) !== buffer.readUInt16LE(start + length - 2)) continue;
      return { reply: buffer.subarray(start, start + length), rest: Buffer.alloc(0) };
    }
  }
  return { rest: buffer.subarray(Math.max(0, buffer.length - MAX_RTU_FRAME + 1)) };
}

/** MBAP frames are cut by their length; the transaction id stands in for the CRC. */
export function findTcpReply(
  buffer: Buffer,
  expected: ExpectedReply,
  transactionId: number,
): Gated {
  let rest = buffer;
  while (rest.length >= MBAP_PREFIX) {
    const length = rest.readUInt16BE(4);
    // Not an MBAP header: where the next frame starts is unknown.
    if (rest.readUInt16BE(2) !== 0 || length < 2 || length > MAX_MBAP_LENGTH) {
      return { rest: Buffer.alloc(0) };
    }
    if (rest.length < MBAP_PREFIX + length) break;
    const id = rest.readUInt16BE(0);
    const frame = rest.subarray(MBAP_PREFIX, MBAP_PREFIX + length);
    rest = rest.subarray(MBAP_PREFIX + length);
    if (id === transactionId && matches(frame, expected)) return { reply: withCrc(frame), rest };
  }
  return { rest };
}
