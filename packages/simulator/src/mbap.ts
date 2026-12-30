/** A Modbus TCP frame: the MBAP header and the PDU. */
export interface MbapFrame {
  readonly transaction: number;
  readonly unit: number;
  /** Function code and data. */
  readonly pdu: Uint8Array;
}

// Modbus Messaging on TCP/IP Implementation Guide V1.0b, MBAP header: transaction id,
// protocol id and length (2 bytes each, high byte first), then the unit id.
const HEADER_BYTES = 7;
// The length counts the unit id and the PDU, so it starts after these bytes.
const UNCOUNTED_BYTES = 6;

/** The length of the frame a byte stream starts with; `undefined`: the header is not there yet. */
export function mbapFrameLength(stream: Uint8Array): number | undefined {
  if (stream.length < UNCOUNTED_BYTES) return undefined;
  const header = new DataView(stream.buffer, stream.byteOffset, UNCOUNTED_BYTES);
  return UNCOUNTED_BYTES + header.getUint16(4);
}

/** `undefined`: not one whole Modbus frame (protocol id not 0, or a length that does not fit). */
export function decodeMbap(frame: Uint8Array): MbapFrame | undefined {
  // A PDU has at least its function code.
  if (frame.length <= HEADER_BYTES) return undefined;
  const header = new DataView(frame.buffer, frame.byteOffset, HEADER_BYTES);
  const protocol = header.getUint16(2);
  const length = header.getUint16(4);
  if (protocol !== 0 || length !== frame.length - UNCOUNTED_BYTES) return undefined;
  return {
    transaction: header.getUint16(0),
    unit: header.getUint8(6),
    pdu: frame.subarray(HEADER_BYTES),
  };
}

export function encodeMbap(frame: MbapFrame): Uint8Array {
  const bytes = new Uint8Array(HEADER_BYTES + frame.pdu.length);
  const header = new DataView(bytes.buffer);
  header.setUint16(0, frame.transaction);
  header.setUint16(4, bytes.length - UNCOUNTED_BYTES);
  header.setUint8(6, frame.unit);
  bytes.set(frame.pdu, HEADER_BYTES);
  return bytes;
}
