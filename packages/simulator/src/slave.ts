import { randomBytes } from 'node:crypto';

import { z } from 'zod';

import type { FaultKind, FaultOpts } from './fault.js';
import { decodeMbap, encodeMbap } from './mbap.js';
import { createMemoryUnit } from './memory-unit.js';
import { modbusAddress } from './modbus-address.js';
import { decodeRequest, isWrite, spaceOf, type Request } from './request-pdu.js';
import { decodeRtu, encodeRtu } from './rtu.js';
import type { SimMemory } from './sim-memory.js';
import type { SimUnit } from './sim-unit.js';
import type { Unit } from './unit.js';

/** One request in the log (simulator/01 §1). */
export interface SimRequest {
  readonly unit: number;
  readonly fn: number;
  readonly address: number;
  readonly count: number;
}

/** Where a slave's side of the line goes. */
export interface Wire {
  send(bytes: Uint8Array): void;
  /** The line drops now and comes back after `ms`. */
  drop(ms: number): void;
}

export interface SlaveOptions {
  readonly framing: 'rtu' | 'mbap';
  /** By unit id. */
  readonly units: ReadonlyMap<number, Unit>;
  readonly wire: Wire;
}

/** The units of one line, at frame level: bytes in, bytes out. */
export interface Slave {
  /** Throws for an id the slave does not serve. */
  unit(id: number): SimUnit;
  /** As `Sim.addUnit`. */
  addUnit(id: number, memory: SimMemory): void;
  readonly requests: readonly SimRequest[];
  /**
   * Takes one whole request frame. The reply, if any, goes to `send`, by default the wire's: a
   * line with several connections answers on the one that asked.
   */
  receive(frame: Uint8Array, send?: Wire['send']): void;
  /** Drops the replies still waiting. */
  close(): void;
}

/** Exception codes: Modbus application protocol V1.1b3, §7. */
const ILLEGAL_FUNCTION = 1;
const ILLEGAL_DATA_ADDRESS = 2;
const ILLEGAL_DATA_VALUE = 3;
const SERVER_DEVICE_FAILURE = 4;

/** The highest unit address: Modbus over serial line V1.02, §2.2. */
const LAST_UNIT = 247;

/** A unit id is one byte of the frame. */
const unitId = z.int().min(0).max(255);

interface Fault {
  readonly kind: FaultKind;
  readonly opts: FaultOpts;
  /** Matching requests still to spoil. */
  left: number;
}

interface Served {
  readonly unit: Unit;
  readonly faults: Fault[];
  gone: boolean;
}

/** A request frame taken off the line, and the way to frame its reply. */
interface Incoming {
  readonly unit: number;
  readonly pdu: Uint8Array;
  reply(unit: number, pdu: Uint8Array): Uint8Array;
}

function unframe(framing: SlaveOptions['framing'], frame: Uint8Array): Incoming | undefined {
  if (framing === 'rtu') {
    const request = decodeRtu(frame);
    return request && { ...request, reply: (unit, pdu) => encodeRtu({ unit, pdu }) };
  }
  const request = decodeMbap(frame);
  if (!request) return undefined;
  const { transaction } = request;
  return { ...request, reply: (unit, pdu) => encodeMbap({ transaction, unit, pdu }) };
}

const exception = (fn: number, code: number): Uint8Array => Uint8Array.of(fn | 0x80, code);

const countOf = (request: Request): number =>
  request.kind === 'read' ? request.count : request.values.length;

function touches(request: Request | undefined, address: number): boolean {
  if (!request) return false;
  return address >= request.address && address < request.address + countOf(request);
}

/** The first fault that hits this request, using up one of its `times`. */
function takeFault(faults: readonly Fault[], request: Request | undefined): Fault | undefined {
  const fault = faults.find(
    ({ left, opts }) => left > 0 && (opts.address === undefined || touches(request, opts.address)),
  );
  if (fault) fault.left -= 1;
  return fault;
}

function readReply(fn: number, unit: Unit, request: Request & { kind: 'read' }): Uint8Array {
  const values = Array.from(
    { length: request.count },
    (_, index) => unit.read(request.space, modbusAddress(request.address + index)) ?? 0,
  );
  if (request.space === 'coil' || request.space === 'discrete') {
    const packed = new Uint8Array(Math.ceil(values.length / 8));
    values.forEach((value, index) => {
      packed[index >> 3] = (packed[index >> 3] ?? 0) | (value << (index & 7));
    });
    return Uint8Array.of(fn, packed.length, ...packed);
  }
  const words = values.flatMap((value) => [value >>> 8, value & 0xff]);
  return Uint8Array.of(fn, words.length, ...words);
}

/** Applies the request to the unit and returns the reply PDU (simulator/01 §3). */
function answer(fn: number, unit: Unit, pdu: Uint8Array, request: Request | undefined): Uint8Array {
  const space = spaceOf(fn);
  if (space === undefined || !unit.has(space)) return exception(fn, ILLEGAL_FUNCTION);
  if (!request) return exception(fn, ILLEGAL_DATA_VALUE);

  // Every address is checked before the first write: a refused request changes nothing.
  const touched = Array.from({ length: countOf(request) }, (_, index) => request.address + index);
  const accepted = touched.every((at) => {
    if (at > 0xffff) return false;
    const address = modbusAddress(at);
    return request.kind === 'read'
      ? unit.read(space, address) !== undefined
      : unit.writable(space, address);
  });
  if (!accepted) return exception(fn, ILLEGAL_DATA_ADDRESS);

  if (request.kind === 'read') return readReply(fn, unit, request);
  unit.writeAll(request.space, modbusAddress(request.address), request.values);
  // All four write replies are the first 5 bytes of their request (V1.1b3 §6).
  return pdu.subarray(0, 5);
}

export function createSlave(options: SlaveOptions): Slave {
  const { framing, wire } = options;
  const served = new Map<number, Served>(
    [...options.units].map(([id, unit]) => [id, { unit, faults: [], gone: false }]),
  );
  const requests: SimRequest[] = [];
  const waiting = new Set<NodeJS.Timeout>();
  let closed = false;

  function sendLater(send: Wire['send'], bytes: Uint8Array, ms: number): void {
    const timer = setTimeout(() => {
      waiting.delete(timer);
      send(bytes);
    }, ms);
    waiting.add(timer);
  }

  return {
    requests,
    addUnit(id, memory) {
      if (served.has(unitId.parse(id))) throw new Error(`unit ${String(id)} is already served`);
      served.set(id, { unit: createMemoryUnit(memory), faults: [], gone: false });
    },
    unit(id) {
      const found = served.get(id);
      if (!found) throw new Error(`no unit ${String(id)}`);
      const { unit, faults } = found;
      return {
        set: (name, value) => {
          unit.set(name, value);
        },
        get: (name) => unit.get(name),
        onWrite: (cb) => {
          unit.onWrite(cb);
        },
        fault(kind, opts = {}) {
          if (kind === 'bad-crc' && framing !== 'rtu') {
            throw new Error('bad-crc needs a serial line: a TCP frame has no CRC');
          }
          faults.push({ kind, opts, left: opts.times ?? 1 });
        },
        gone() {
          found.gone = true;
        },
        back() {
          found.gone = false;
        },
      };
    },
    receive(
      frame,
      send = (bytes) => {
        wire.send(bytes);
      },
    ) {
      if (closed) return;
      const incoming = unframe(framing, frame);
      if (!incoming) return;
      const target = served.get(incoming.unit);
      const fn = incoming.pdu[0];
      if (!target || fn === undefined) return;

      const request = decodeRequest(incoming.pdu);
      requests.push({
        unit: incoming.unit,
        fn,
        address: request?.address ?? 0,
        count: request ? countOf(request) : 0,
      });
      // A write to unit 0, the broadcast, is ignored, also when unit 0 is served.
      if (target.gone || (incoming.unit === 0 && isWrite(fn))) return;

      const fault = takeFault(target.faults, request);
      if (fault?.kind === 'exception') {
        const code = fault.opts.code ?? SERVER_DEVICE_FAILURE;
        send(incoming.reply(incoming.unit, exception(fn, code)));
        return;
      }

      const pdu = answer(fn, target.unit, incoming.pdu, request);
      const reply = incoming.reply(incoming.unit, pdu);
      switch (fault?.kind) {
        case undefined:
          send(reply);
          break;
        case 'timeout':
          break;
        case 'late-response':
          sendLater(send, reply, fault.opts.ms ?? 0);
          break;
        case 'truncated':
          send(reply.subarray(0, Math.floor(reply.length / 2)));
          break;
        case 'bad-crc':
          send(reply.map((byte, index) => (index === reply.length - 1 ? byte ^ 0xff : byte)));
          break;
        case 'wrong-unit':
          send(incoming.reply((incoming.unit % LAST_UNIT) + 1, pdu));
          break;
        case 'garbage':
          send(randomBytes(reply.length));
          break;
        case 'disconnect':
          wire.drop(fault.opts.ms ?? 0);
          break;
      }
    },
    close() {
      closed = true;
      for (const timer of waiting) clearTimeout(timer);
      waiting.clear();
    },
  };
}
