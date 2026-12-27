/** A Modbus TCP frame: the MBAP header and the PDU. */
export interface MbapFrame {
  readonly transaction: number;
  readonly unit: number;
  /** Function code and data. */
  readonly pdu: Uint8Array;
}

/** `undefined`: not one whole Modbus frame (protocol id not 0, or a length that does not fit). */
export function decodeMbap(frame: Uint8Array): MbapFrame | undefined {
  throw new Error('NotImplemented', { cause: frame });
}

export function encodeMbap(frame: MbapFrame): Uint8Array {
  throw new Error('NotImplemented', { cause: frame });
}
