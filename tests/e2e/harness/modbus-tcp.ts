import { once } from 'node:events';
import { connect } from 'node:net';
import type { Endpoint } from '@kapsle/simulator';
import { onTestFinished } from 'vitest';

/*
 * A Modbus TCP client that shows what is on the line, faults included. It is the test's own, so it
 * shares no framing code with the simulator. Frames: Modbus Messaging on TCP/IP V1.0b, §3.1.
 */

/** A frame without its length: the transaction id, the unit id and the PDU. */
export interface Frame {
  readonly transaction: number;
  readonly unit: number;
  readonly pdu: readonly number[];
}

const word = (value: number): number[] => [value >> 8, value & 0xff];

export const encode = ({ transaction, unit, pdu }: Frame): Buffer =>
  Buffer.from([...word(transaction), 0, 0, ...word(pdu.length + 1), unit, ...pdu]);

/** Request PDUs: function code, address, then a count or a value. */
export const readCoils = (address: number, count = 1): number[] => [
  1,
  ...word(address),
  ...word(count),
];
export const readHolding = (address: number, count = 1): number[] => [
  3,
  ...word(address),
  ...word(count),
];
export const writeCoil = (address: number, value: boolean): number[] => [
  5,
  ...word(address),
  ...word(value ? 0xff00 : 0),
];
export const writeRegister = (address: number, value: number): number[] => [
  6,
  ...word(address),
  ...word(value),
];

/** The reply PDU of a read of one holding register. */
export const holdingReply = (value: number): number[] => [3, 2, ...word(value)];

export interface ModbusClient {
  /** Writes bytes as they are: a part of a frame, or more than one. */
  write(bytes: Uint8Array): void;
  send(frame: Frame): void;
  /** The next whole frame from the line. */
  next(): Promise<Frame>;
  /** Sends the frame and returns the next one from the line. */
  request(frame: Frame): Promise<Frame>;
  /**
   * Everything from the line up to and with `end`, as bytes, for replies that are no frames. Not
   * to be mixed with `next`.
   */
  until(end: Uint8Array): Promise<Buffer>;
  /** Bytes received and not yet taken by `next` or `until`. */
  readonly unread: Buffer;
  /** Resolves when the connection is gone. */
  readonly closed: Promise<void>;
}

/** Connects to the endpoint. The connection is closed after the test. */
export async function connectModbus(endpoint: Endpoint): Promise<ModbusClient> {
  if (endpoint.kind !== 'tcp') throw new Error(`not a TCP endpoint: ${endpoint.kind}`);
  const socket = connect(endpoint.port, endpoint.host);
  onTestFinished(() => {
    socket.destroy();
  });
  await once(socket, 'connect');
  socket.setNoDelay(true);

  let unread = Buffer.alloc(0);
  let gone = false;
  let wake = (): void => undefined;
  socket.on('data', (chunk) => {
    unread = Buffer.concat([unread, chunk]);
    wake();
  });
  // A dropped line may reset the connection; `close` follows.
  socket.on('error', () => undefined);
  const closed = new Promise<void>((resolve) => {
    socket.on('close', () => {
      gone = true;
      wake();
      resolve();
    });
  });

  /** Takes the first `length()` bytes once `length()` knows how many there are. */
  async function take(length: () => number | undefined): Promise<Buffer> {
    for (;;) {
      const bytes = length();
      if (bytes !== undefined) {
        const taken = unread.subarray(0, bytes);
        unread = unread.subarray(bytes);
        return taken;
      }
      if (gone) throw new Error(`connection closed, unread: ${unread.toString('hex')}`);
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }

  async function next(): Promise<Frame> {
    const frame = await take(() => {
      if (unread.length < 6) return undefined;
      const length = 6 + unread.readUInt16BE(4);
      return unread.length < length ? undefined : length;
    });
    return {
      transaction: frame.readUInt16BE(0),
      unit: frame.readUInt8(6),
      pdu: [...frame.subarray(7)],
    };
  }

  const send = (frame: Frame): void => {
    socket.write(encode(frame));
  };

  return {
    write: (bytes) => {
      socket.write(bytes);
    },
    send,
    next,
    request: (frame) => {
      send(frame);
      return next();
    },
    until: (end) =>
      take(() => {
        const at = unread.indexOf(end);
        return at < 0 ? undefined : at + end.length;
      }),
    get unread() {
      return unread;
    },
    closed,
  };
}
