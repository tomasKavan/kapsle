/** Stored gears on scripted buses, for the tests of this package; not exported. */
import { millis, type CallOutcome, type Response, type Value } from '@kapsle/module-sdk';
import { FakeKv } from '@kapsle/module-sdk/testing';

import type { DaliBusExceptionKind } from '../dali-bus-exception-kind.js';
import type { DaliAddress, DaliAnswer, DaliBusTransaction, DaliFrame } from '../frame-model.js';
import { DaliFrames } from '../frames.js';
import { queryActualLevel, queryGroups0to7, queryGroups8to15, queryStatus } from '../queries.js';
import { RigFactory, startedRig, type Rig } from './dali-driver-fixtures.js';
import { FakeDaliController } from './fake-dali-controller.js';

export type Outcome = CallOutcome<DaliBusTransaction, DaliBusExceptionKind>;

export const short = (address: number): DaliAddress => ({ kind: 'short', address });
export const levelQuery = (address: number): DaliFrame => queryActualLevel(short(address)).frame;
export const statusQuery = (address: number): DaliFrame => queryStatus(short(address)).frame;
export const groupsLowQuery = (address: number): DaliFrame => queryGroups0to7(short(address)).frame;
export const groupsHighQuery = (address: number): DaliFrame =>
  queryGroups8to15(short(address)).frame;

/** ADD TO GROUP or REMOVE FROM GROUP, to any address. */
export const isGroupCommand = ({ dataByte, sendTwice }: DaliFrame): boolean =>
  sendTwice && dataByte >= 0x60 && dataByte <= 0x7f;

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
  /** The group bits of the gears made by `gear`, by short address. */
  readonly #groupBits = new Map<number, number>();
  #mark = 0;
  now: () => number = () => 0;

  constructor(opts?: ConstructorParameters<typeof FakeDaliController>[0]) {
    this.controller = new FakeDaliController(opts);
    // Matches nothing: it only sees every frame go by.
    this.controller.reply(
      (frame) => {
        this.#times.push({ at: this.now(), frame });
        this.#regroup(frame);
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

  /** From now on the gear answers its groups, and ADD and REMOVE sent to it change them. */
  gear(shortAddr: number, groups: readonly number[]): void {
    this.#setGroupBits(
      shortAddr,
      groups.reduce((bits, group) => bits | (1 << group), 0),
    );
  }

  /** The groups a gear made by `gear` is in now. */
  groupsOn(shortAddr: number): readonly number[] {
    const bits = this.#groupBits.get(shortAddr) ?? 0;
    return Array.from({ length: 16 }, (_, group) => group).filter((g) => (bits & (1 << g)) !== 0);
  }

  #setGroupBits(shortAddr: number, bits: number): void {
    this.#groupBits.set(shortAddr, bits);
    const low = groupsLowQuery(shortAddr);
    const high = groupsHighQuery(shortAddr);
    this.answer(low, answered(low, bits & 0xff));
    this.answer(high, answered(high, bits >> 8));
  }

  #regroup(frame: DaliFrame): void {
    if (!isGroupCommand(frame)) return;
    const bit = 1 << (frame.dataByte & 0x0f);
    for (const [shortAddr, bits] of this.#groupBits) {
      if (frame.addressByte !== DaliFrames.addToGroup(short(shortAddr), 0).addressByte) continue;
      this.#setGroupBits(shortAddr, frame.dataByte < 0x70 ? bits | bit : bits & ~bit);
    }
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
  /** The kv-store itself, instead of one over `records`. */
  readonly kv?: FakeKv;
  /** Scripts the buses before the driver starts. */
  readonly prepare?: (bus: GearBus, other: GearBus) => void;
}): Promise<GearRig> {
  const bus = new GearBus(options?.queue && { queue: options.queue });
  const other = new GearBus();
  const kv = options?.kv ?? new FakeKv(options?.records ?? { 'bus.0.gear.5': {} });
  options?.prepare?.(bus, other);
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
