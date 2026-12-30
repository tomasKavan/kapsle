// The far end of a `dali-foxtron-ASCII` controller, on a fake line and clock (18 §6).
import { FakeLineTransport } from '@kapsle/line-kit/testing';
import { millis, Values, type CallOutcome } from '@kapsle/module-sdk';
import { FakeClock, FakeLogger, FakePluginRegistry } from '@kapsle/module-sdk/testing';

import type { DaliBusExceptionKind } from '../dali-bus-exception-kind.js';
import type { DaliBusHealth } from '../dali-bus-health.js';
import type { DaliControllerFactory } from '../dali-controller-factory.js';
import type { DaliController } from '../dali-controller.js';
import type { DaliSendOptions } from '../dali-send-options.js';
import type { DaliBusTransaction, DaliFrame } from '../frame-model.js';
import { foxtronAsciiPlugin } from '../foxtron-plugin.js';

const SOH = 0x01;
const ETB = 0x17;

const hex = (byte: number): string => byte.toString(16).toUpperCase().padStart(2, '0');

/** The characters between SOH and ETB, as they are. */
export const rawMessage = (text: string): Uint8Array =>
  Uint8Array.from([SOH, ...new TextEncoder().encode(text), ETB]);

/** One message: the data bytes and their checksum, in ASCII hex. */
export function message(...data: number[]): Uint8Array {
  const sum = data.reduce((a, b) => a + b, 0);
  return rawMessage([...data, 0xff - (sum % 0x100)].map(hex).join(''));
}

/** The data bytes of a written message; throws on broken framing or a wrong checksum. */
function dataOf(bytes: Uint8Array): number[] {
  const text = new TextDecoder().decode(bytes.slice(1, -1));
  const data = (text.match(/../g) ?? []).slice(0, -1).map((pair) => Number.parseInt(pair, 16));
  const expected = message(...data);
  if (expected.length !== bytes.length || expected.some((b, i) => b !== bytes[i])) {
    throw new Error(`not a message: ${JSON.stringify([...bytes])}`);
  }
  return data;
}

export async function foxtronFactory(): Promise<DaliControllerFactory<object>> {
  return foxtronAsciiPlugin({ Values, plugins: new FakePluginRegistry() });
}

/** A send and, once it is over, its outcome. */
export interface Sending {
  outcome?: CallOutcome<DaliBusTransaction, DaliBusExceptionKind>;
}

export interface Bench {
  readonly clock: FakeClock;
  readonly line: FakeLineTransport;
  readonly controller: DaliController;
  readonly traffic: DaliBusTransaction[];
  readonly healths: DaliBusHealth[];
  /** Every message written so far, as data bytes. */
  written(): number[][];
  /** The written messages of one type. */
  writtenOfType(type: number): number[][];
  /** One message arrives, and what it woke settles. */
  receive(...data: number[]): Promise<void>;
  advance(ms: number): Promise<void>;
  send(frame: DaliFrame, opts?: DaliSendOptions): Promise<Sending>;
}

/** A controller that is not open yet, on a line that is not open yet. */
export async function bench(): Promise<Bench> {
  const clock = new FakeClock();
  const line = new FakeLineTransport({ clock });
  const factory = await foxtronFactory();
  const controller = factory.create(line, {}, { clock, log: new FakeLogger() }).get(0);
  if (controller === undefined) throw new Error('no controller at busIndex 0');

  const traffic: DaliBusTransaction[] = [];
  const healths: DaliBusHealth[] = [];
  controller.onTraffic((t) => traffic.push(t));
  controller.onHealth((h) => healths.push(h));

  const written = (): number[][] => line.written.map((w) => dataOf(w.bytes));
  const advance = (ms: number): Promise<void> => clock.advance(millis(ms));

  return {
    clock,
    line,
    controller,
    traffic,
    healths,
    written,
    writtenOfType: (type) => written().filter((data) => data[0] === type),
    async receive(...data) {
      line.feed(message(...data));
      await advance(0);
    },
    advance,
    async send(frame, opts) {
      const sending: Sending = {};
      void controller.send(frame, opts).then((outcome) => {
        sending.outcome = outcome;
      });
      await advance(0);
      return sending;
    },
  };
}

/** Line and controller open; the power status asked in `open()` is not answered yet. */
export async function openBench(): Promise<Bench> {
  const b = await bench();
  await b.line.open();
  await b.controller.open();
  await b.advance(0);
  return b;
}

/** As `openBench`, with the power status answered: the bus is `online`. */
export async function onlineBench(): Promise<Bench> {
  const b = await openBench();
  await b.receive(0x07, 0x03, 0x00, 0x00);
  return b;
}
