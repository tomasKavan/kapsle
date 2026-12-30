import { EventEmitter } from 'node:events';

import type { LineTransport } from '@kapsle/line-kit';

import { expectedReply, findRtuReply, findTcpReply, type ExpectedReply } from './reply-gate.js';

interface Pending {
  readonly expected: ExpectedReply;
  readonly transactionId: number;
}

/**
 * The port `modbus-serial` talks to, built on a `LineTransport` (11 §3). The library hands it RTU
 * frames and takes RTU frames from it; on TCP the MBAP header is added and removed here. Only a
 * reply that passes the gate of 11 §2 reaches the library.
 */
export class LinePort extends EventEmitter {
  /** The library asks before each request; the state of the line is `write`'s to say. */
  readonly isOpen: boolean = true;
  // The library keeps one request at a time under this key; the id on the wire is our own.
  _transactionIdRead = 1;
  _transactionIdWrite = 1;

  readonly #framing: 'rtu' | 'tcp';
  readonly #line: LineTransport;
  #buffer: Buffer = Buffer.alloc(0);
  #pending: Pending | undefined;
  #refused: () => void = () => undefined;
  #transactionId = 0;

  /** @param heard called on every chunk the line receives */
  constructor(framing: 'rtu' | 'tcp', line: LineTransport, heard: () => void) {
    super();
    this.#framing = framing;
    this.#line = line;
    line.onData((bytes) => {
      heard();
      this.#receive(bytes);
    });
  }

  open(callback: () => void): void {
    callback();
  }

  close(callback: () => void): void {
    callback();
  }

  /** Empties the receive buffer for a new request; `refused`: the line did not take it. */
  begin(refused: () => void): void {
    this.end();
    this.#refused = refused;
  }

  /** Nothing is waited for any more. */
  end(): void {
    this.#pending = undefined;
    this.#buffer = Buffer.alloc(0);
  }

  write(request: Buffer): void {
    this.#transactionId = (this.#transactionId + 1) & 0xffff;
    const pending = { expected: expectedReply(request), transactionId: this.#transactionId };
    this.#pending = pending;
    const bytes = this.#framing === 'rtu' ? request : this.#mbap(request);
    const refused = this.#refused;
    this.#line.write(bytes).catch(() => {
      // Too late for a request that is over.
      if (this.#pending === pending) refused();
    });
  }

  #mbap(request: Buffer): Buffer {
    const frame = request.subarray(0, -2);
    const header = Buffer.alloc(6);
    header.writeUInt16BE(this.#transactionId, 0);
    header.writeUInt16BE(frame.length, 4);
    return Buffer.concat([header, frame]);
  }

  #receive(bytes: Uint8Array): void {
    const pending = this.#pending;
    if (pending === undefined) return;
    const buffer = Buffer.concat([this.#buffer, bytes]);
    const { reply, rest } =
      this.#framing === 'rtu'
        ? findRtuReply(buffer, pending.expected)
        : findTcpReply(buffer, pending.expected, pending.transactionId);
    this.#buffer = rest;
    if (reply === undefined) return;
    this.#pending = undefined;
    this.emit('data', reply);
  }
}
