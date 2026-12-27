import { spawnSync } from 'node:child_process';
import { closeSync, constants, open, writeSync } from 'node:fs';
import { ReadStream } from 'node:tty';
import { promisify } from 'node:util';
import type { Endpoint } from '@kapsle/simulator';
import { onTestFinished } from 'vitest';

/*
 * A Modbus RTU master on a serial port that shows what is on the line, faults included. It is the
 * test's own, so it shares no framing code with the simulator. Frames: Modbus over serial line V1.02.
 */

/** A frame without its CRC: the unit id and the PDU. */
export interface RtuFrame {
  readonly unit: number;
  readonly pdu: readonly number[];
}

/** The CRC of a frame, as its two bytes on the line. */
function crc(bytes: Uint8Array): number[] {
  let value = 0xffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xa001 : value >>> 1;
  }
  return [value & 0xff, value >>> 8];
}

export function encodeRtu({ unit, pdu }: RtuFrame): Buffer {
  const body = Buffer.from([unit, ...pdu]);
  return Buffer.from([...body, ...crc(body)]);
}

/** The length of the reply that starts `bytes`, once enough of it is there to know. */
function replyLength(bytes: Buffer): number | undefined {
  const fn = bytes[1];
  const count = bytes[2];
  if (fn === undefined || count === undefined) return undefined;
  // Unit, function code and CRC around: an exception code, a byte count with data, or an echo.
  if (fn & 0x80) return 5;
  return fn <= 4 ? 5 + count : 8;
}

export interface RtuClient {
  /** Writes bytes as they are: a part of a frame, or more than one. */
  write(bytes: Uint8Array): void;
  send(frame: RtuFrame): void;
  /** The next reply from the line. Throws when its CRC is wrong. */
  next(): Promise<RtuFrame>;
  /** Sends the frame and returns the next one from the line. */
  request(frame: RtuFrame): Promise<RtuFrame>;
  /**
   * Everything from the line up to and with `end`, as bytes, for replies that are no frames. Not
   * to be mixed with `next`.
   */
  until(end: Uint8Array): Promise<Buffer>;
  /** Bytes received and not yet taken by `next` or `until`. */
  readonly unread: Buffer;
  /** Resolves when the line is gone. */
  readonly closed: Promise<void>;
  /** Closes the port; the line stays. */
  close(): Promise<void>;
}

/** Opens the port in raw mode. It is closed after the test. Rejects when it cannot be opened. */
export async function openSerial(endpoint: Endpoint): Promise<RtuClient> {
  if (endpoint.kind !== 'serial') throw new Error(`not a serial endpoint: ${endpoint.kind}`);
  const fd = await promisify(open)(endpoint.path, constants.O_RDWR | constants.O_NOCTTY);
  const stty = spawnSync('stty', ['raw', '-echo'], { stdio: [fd, 'ignore', 'pipe'] });
  if (stty.status !== 0) {
    closeSync(fd);
    throw new Error(`stty ${endpoint.path}: ${String(stty.stderr)}`);
  }
  const port = new ReadStream(fd);
  onTestFinished(() => {
    port.destroy();
  });

  let unread = Buffer.alloc(0);
  let gone = false;
  let wake = (): void => undefined;
  port.on('data', (chunk: Buffer) => {
    unread = Buffer.concat([unread, chunk]);
    wake();
  });
  // A dropped line reads as an error or as the end; `close` follows.
  port.on('error', () => undefined);
  const closed = new Promise<void>((resolve) => {
    port.on('close', () => {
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
      if (gone) throw new Error(`line closed, unread: ${unread.toString('hex')}`);
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }

  async function next(): Promise<RtuFrame> {
    const frame = await take(() => {
      const length = replyLength(unread);
      return length === undefined || unread.length < length ? undefined : length;
    });
    const reply = { unit: frame.readUInt8(0), pdu: [...frame.subarray(1, -2)] };
    if (!encodeRtu(reply).equals(frame)) throw new Error(`wrong CRC: ${frame.toString('hex')}`);
    return reply;
  }

  const write = (bytes: Uint8Array): void => {
    writeSync(fd, bytes);
  };
  const send = (frame: RtuFrame): void => {
    write(encodeRtu(frame));
  };

  return {
    write,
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
    close() {
      port.destroy();
      return closed;
    },
  };
}
