import { Values, type ValueType } from '@kapsle/module-sdk';

import { notImplemented } from './not-implemented.js';

/** Whom a forward frame is for (18 §5). */
export type DaliAddress =
  | { readonly kind: 'short'; readonly address: number } // 0-63
  | { readonly kind: 'group'; readonly group: number } // 0-15
  | { readonly kind: 'broadcast' };

/** A 16-bit forward frame, ready for the wire (18 §5). */
export interface DaliFrame {
  readonly addressByte: number;
  readonly dataByte: number;
  /** Set by the constructor of the frame, never by the sender. */
  readonly sendTwice: boolean;
}

/** A backward frame (18 §5). */
export interface DaliAnswer {
  /** Something answered, unreadably. */
  readonly garbled: boolean;
  /** Absent iff `garbled`. */
  readonly value?: number;
}

/** A forward frame seen on the bus, with what answered it (18 §5). */
export interface DaliBusTransaction {
  readonly forward: DaliFrame;
  /** Absent: nothing answered. */
  readonly backward?: DaliAnswer;
  readonly origin: 'self' | 'other' | 'unknown';
  readonly observedAt: Date;
}

/** Wire form of a `DaliFrame`. */
export const DaliFrameCodec: ValueType<DaliFrame> = Values.struct({
  addressByte: Values.uint8(),
  dataByte: Values.uint8(),
  sendTwice: Values.bool(),
});

const transactionWire = Values.struct({
  forward: DaliFrameCodec,
  backward: Values.optional(
    Values.struct({ garbled: Values.bool(), value: Values.optional(Values.uint8()) }),
  ),
  origin: Values.string({ enumValues: ['self', 'other', 'unknown'] }),
  observedAt: Values.timestamp(),
});

/** Wire form of a `DaliBusTransaction`. */
export const DaliBusTransactionCodec: ValueType<DaliBusTransaction> = {
  schema: transactionWire.schema,
  codec: {
    validate: (wire) => transactionWire.codec.validate(wire),
    decode: (wire) => notImplemented('DaliBusTransactionCodec.decode', wire),
    encode: (transaction) => notImplemented('DaliBusTransactionCodec.encode', transaction),
  },
};
