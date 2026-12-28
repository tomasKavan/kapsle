/** Stored gears on scripted buses, for the tests of this package; not exported. */
import { millis, type CallOutcome, type Response, type Value } from '@kapsle/module-sdk';
import { FakeKv } from '@kapsle/module-sdk/testing';

import type { DaliBusExceptionKind } from '../dali-bus-exception-kind.js';
import type { DaliAddress, DaliAnswer, DaliBusTransaction, DaliFrame } from '../frame-model.js';
import { queryActualLevel, queryStatus } from '../queries.js';
import { RigFactory, startedRig, type Rig } from './dali-driver-fixtures.js';
import { FakeDaliController } from './fake-dali-controller.js';

export type Outcome = CallOutcome<DaliBusTransaction, DaliBusExceptionKind>;

export const short = (address: number): DaliAddress => ({ kind: 'short', address });
export const levelQuery = (address: number): DaliFrame => queryActualLevel(short(address)).frame;
export const statusQuery = (address: number): DaliFrame => queryStatus(short(address)).frame;

export function transaction(
  forward: DaliFrame,
  backward?: DaliAnswer,
  origin: DaliBusTransaction['origin'] = 'other',
): DaliBusTransaction {
  return { forward, origin, observedAt: new Date(0), ...(backward && { backward }) };
}

/** The outcome of a frame that was sent; without `backward` nothing answered. */
export function sent(forward: DaliFrame, backward?: DaliAnswer): Outcome {
  return { ok: true, result: transaction(forward, backward, 'self') };
}

export const answered = (forward: DaliFrame, value: number): Outcome =>
  sent(forward, { garbled: false, value });

const key = (frame: DaliFrame): string => `${String(frame.addressByte)}:${String(frame.dataByte)}`;

/** A `FakeDaliController` whose bus is silent unless `answer` says otherwise. */
export class GearBus {
  readonly controller: FakeDaliController;
  /** `clock.now()` of each frame since `clear`, for frames that are not held. */
  readonly #times: { readonly at: number; readonly frame: DaliFrame }[] = [];
  readonly #current = new Map<string, symbol>();
  #mark = 0;
  now: () => number = () => 0;

  constructor(opts?: ConstructorParameters<typeof FakeDaliController>[0]) {
    this.controller = new FakeDaliController(opts);
    // Matches nothing: it only sees every frame go by.
    this.controller.reply(
      (frame) => {
        this.#times.push({ at: this.now(), frame });
        return false;
      },
      { ok: false, kind: 'unreachable', detail: 'never used' },
    );
    this.controller.reply(
      (frame) => !this.#current.has(key(frame)),
      sent({ addressByte: 0xbb, dataByte: 0, sendTwice: false }),
    );
  }

  /** What `frame` answers from now on. */
  answer(frame: DaliFrame, outcome: Outcome = sent(frame)): void {
    const token = Symbol();
    this.#current.set(key(frame), token);
    this.controller.reply((f) => this.#current.get(key(f)) === token, outcome);
  }

  /** A transaction of another master. */
  tap(forward: DaliFrame, origin?: DaliBusTransaction['origin']): void {
    this.controller.traffic(transaction(forward, undefined, origin));
  }

  /** Forgets the frames sent so far. */
  clear(): void {
    this.#mark = this.controller.sent.length;
    this.#times.length = 0;
  }

  frames(): readonly DaliFrame[] {
    return this.controller.sent.slice(this.#mark).map((s) => s.frame);
  }

  /** When each frame equal to `frame` was sent. */
  times(frame: DaliFrame): readonly number[] {
    return this.#times.filter((t) => key(t.frame) === key(frame)).map((t) => t.at);
  }

  count(frame: DaliFrame): number {
    return this.frames().filter((f) => key(f) === key(frame)).length;
  }
}

export interface GearRig {
  readonly rig: Rig;
  readonly kv: FakeKv;
  readonly bus: GearBus;
  /** The bus of `busIndex` 1; there only with `twoBuses`. */
  readonly other: GearBus;
}

/** A started driver over `records`; gear 5 of bus 0 is saved by default. */
export async function gearRig(options?: {
  readonly records?: Readonly<Record<string, Value>>;
  readonly queue?: { readonly depth: number; readonly priorities?: boolean };
  readonly twoBuses?: boolean;
}): Promise<GearRig> {
  const bus = new GearBus(options?.queue && { queue: options.queue });
  const other = new GearBus();
  const kv = new FakeKv(options?.records ?? { 'bus.0.gear.5': {} });
  const factory = new RigFactory(
    options?.twoBuses === true ? { 0: bus.controller, 1: other.controller } : { 0: bus.controller },
  );
  const rig = await startedRig({ factory, kv });
  bus.now = other.now = () => rig.ctx.clock.now();
  await rig.settle();
  return { rig, kv, bus, other };
}

export const pass = (rig: Rig, ms: number): Promise<void> => rig.ctx.clock.advance(millis(ms));

export function bodyOf(response: Response): Value {
  if (!response.ok) throw new Error(`${response.error.kind}: ${response.error.detail}`);
  return response.body;
}

export async function getBody(rig: Rig, name: string): Promise<Value> {
  return bodyOf(await rig.get(name));
}

/** Throws unless `response` failed with `kind`. */
export function expectError(response: Response, kind: string): void {
  if (response.ok) throw new Error(`expected \`${kind}\`, got ${JSON.stringify(response.body)}`);
  if (response.error.kind !== kind) {
    throw new Error(
      `expected \`${kind}\`, got \`${response.error.kind}\`: ${response.error.detail}`,
    );
  }
}

interface Introspected {
  readonly devices: readonly { tail: string; kind: string; group?: string }[];
  readonly groups?: Readonly<Record<string, Value>>;
}

function isIntrospected(body: unknown): body is Introspected {
  return (
    typeof body === 'object' && body !== null && 'devices' in body && Array.isArray(body.devices)
  );
}

/** `$introspect` of the driver. */
export async function introspect(rig: Rig): Promise<Introspected> {
  const body: unknown = await getBody(rig, '$introspect');
  if (!isIntrospected(body)) throw new Error('$introspect answers no device list');
  return body;
}

/** The tails of the bound gears, sorted. */
export async function gearTails(rig: Rig): Promise<readonly string[]> {
  const { devices } = await introspect(rig);
  return devices
    .filter((device) => device.kind === 'dali.gear')
    .map((device) => device.tail)
    .sort();
}
