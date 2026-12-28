/**
 * Buses whose gears react to the commissioning commands, for the tests of this package; not
 * exported. A gear follows IEC 62386-102 as far as it is recalled, not checked against its text.
 */
import type { Request, Response, Value } from '@kapsle/module-sdk';
import { FakeKv } from '@kapsle/module-sdk/testing';

import type { DaliSendOptions } from '../dali-send-options.js';
import type { DaliAnswer, DaliFrame } from '../frame-model.js';
import { commandAddressByte } from '../command-address-byte.js';
import { RigFactory, startedRig, type Rig } from './dali-driver-fixtures.js';
import { FakeDaliController } from './fake-dali-controller.js';
import { pass, sent, type Outcome } from './gear-fixtures.js';

export interface SimGear {
  /** What RANDOMISE gives this gear. */
  readonly randomOnRandomise: number;
  randomAddress: number;
  shortAddr: number | undefined;
  /** One bit per group. */
  groupBits: number;
  fadeTime: number | undefined;
  fadeRate: number | undefined;
  /** What QUERY ACTUAL LEVEL and QUERY STATUS answer; without one the gear is silent. */
  level: number | undefined;
  status: number | undefined;
  initialised: boolean;
  withdrawn: boolean;
  /** PROGRAM SHORT ADDRESS does nothing. */
  ignoresProgram: boolean;
}

const YES: DaliAnswer = { garbled: false, value: 0xff };
const GARBLED: DaliAnswer = { garbled: true };

const value = (byte: number): DaliAnswer => ({ garbled: false, value: byte });

const answerOf = (byte: number | undefined): DaliAnswer[] =>
  byte === undefined ? [] : [value(byte)];

/** Several gears that answer at once collide. */
const together = (answers: readonly DaliAnswer[]): DaliAnswer | undefined =>
  answers.length > 1 ? GARBLED : answers[0];

const bitsOf = (groups: readonly number[]): number =>
  groups.reduce((bits, group) => bits | (1 << group), 0);

export class CommissioningBus extends FakeDaliController {
  readonly gears: SimGear[] = [];
  /** An outcome given here replaces what the gears do; the frame then reaches no gear. */
  intercept: (frame: DaliFrame) => Outcome | undefined = () => undefined;
  #search = 0xffffff;
  #dtr = 0;
  #mark = 0;

  constructor() {
    super({ queue: { depth: 1, priorities: true } });
    // `send` of the base only records and holds; its outcome is not used.
    this.reply(() => true, sent({ addressByte: 0, dataByte: 0, sendTwice: false }));
  }

  /** A gear on the bus; without `shortAddr` it has none. */
  add(
    randomAddress: number,
    options?: { readonly shortAddr?: number; readonly groups?: readonly number[] },
  ): SimGear {
    const gear: SimGear = {
      randomOnRandomise: randomAddress,
      randomAddress: 0xffffff,
      shortAddr: options?.shortAddr,
      groupBits: bitsOf(options?.groups ?? []),
      fadeTime: undefined,
      fadeRate: undefined,
      level: undefined,
      status: undefined,
      initialised: false,
      withdrawn: false,
      ignoresProgram: false,
    };
    this.gears.push(gear);
    return gear;
  }

  remove(gear: SimGear): void {
    this.gears.splice(this.gears.indexOf(gear), 1);
  }

  override async send(frame: DaliFrame, opts?: DaliSendOptions): Promise<Outcome> {
    await super.send(frame, opts);
    return this.intercept(frame) ?? sent(frame, this.#apply(frame));
  }

  /** Forgets the frames sent so far. */
  clear(): void {
    this.#mark = this.sent.length;
  }

  /** Each frame since `clear`, with its options. */
  log(): FakeDaliController['sent'] {
    return this.sent.slice(this.#mark);
  }

  frames(): readonly DaliFrame[] {
    return this.log().map((s) => s.frame);
  }

  #apply({ addressByte, dataByte }: DaliFrame): DaliAnswer | undefined {
    // Special commands have their own range of address bytes.
    return addressByte >= 0xa0 && addressByte <= 0xcb
      ? this.#special(addressByte, dataByte)
      : this.#command(addressByte, dataByte);
  }

  #special(code: number, data: number): DaliAnswer | undefined {
    const initialised = this.gears.filter((g) => g.initialised);
    const selected = initialised.filter((g) => g.randomAddress === this.#search);
    switch (code) {
      case 0xa1: // TERMINATE
        for (const g of this.gears) g.initialised = false;
        return undefined;
      case 0xa3: // DTR
        this.#dtr = data;
        return undefined;
      case 0xa5: // INITIALISE
        for (const g of this.gears) {
          const meant =
            data === 0x00 ||
            (data === 0xff ? g.shortAddr === undefined : g.shortAddr === data >> 1);
          if (!meant) continue;
          g.initialised = true;
          g.withdrawn = false;
        }
        return undefined;
      case 0xa7: // RANDOMISE
        for (const g of initialised) g.randomAddress = g.randomOnRandomise;
        return undefined;
      case 0xa9: // COMPARE
        return together(
          initialised.filter((g) => !g.withdrawn && g.randomAddress <= this.#search).map(() => YES),
        );
      case 0xab: // WITHDRAW
        for (const g of selected) g.withdrawn = true;
        return undefined;
      case 0xb1: // SEARCHADDRH
        this.#search = (this.#search & 0x00ffff) | (data << 16);
        return undefined;
      case 0xb3: // SEARCHADDRM
        this.#search = (this.#search & 0xff00ff) | (data << 8);
        return undefined;
      case 0xb5: // SEARCHADDRL
        this.#search = (this.#search & 0xffff00) | data;
        return undefined;
      case 0xb7: // PROGRAM SHORT ADDRESS
        for (const g of selected) {
          if (!g.ignoresProgram) g.shortAddr = data === 0xff ? undefined : data >> 1;
        }
        return undefined;
      case 0xb9: // VERIFY SHORT ADDRESS
        return together(initialised.filter((g) => g.shortAddr === data >> 1).map(() => YES));
      default:
        return undefined;
    }
  }

  #command(addressByte: number, opcode: number): DaliAnswer | undefined {
    const named = this.gears.filter(
      (g) =>
        addressByte === 0xff ||
        (g.shortAddr !== undefined &&
          addressByte === commandAddressByte({ kind: 'short', address: g.shortAddr })),
    );
    const group = 1 << (opcode & 0x0f);
    for (const g of named) {
      if (opcode === 0x80) g.shortAddr = this.#dtr === 0xff ? undefined : this.#dtr >> 1;
      else if (opcode === 0x2e) g.fadeTime = this.#dtr;
      else if (opcode === 0x2f) g.fadeRate = this.#dtr;
      else if (opcode >= 0x60 && opcode <= 0x6f) g.groupBits |= group;
      else if (opcode >= 0x70 && opcode <= 0x7f) g.groupBits &= ~group;
    }
    if (opcode === 0xc0) return together(named.map((g) => value(g.groupBits & 0xff)));
    if (opcode === 0xc1) return together(named.map((g) => value(g.groupBits >> 8)));
    if (opcode === 0x90) return together(named.flatMap((g) => answerOf(g.status)));
    if (opcode === 0xa0) return together(named.flatMap((g) => answerOf(g.level)));
    return undefined;
  }
}

/** The groups the gear is in. */
export const groupsOf = (gear: SimGear): readonly number[] =>
  Array.from({ length: 16 }, (_, group) => group).filter((g) => (gear.groupBits & (1 << g)) !== 0);

export interface CommissioningRig {
  readonly rig: Rig;
  readonly kv: FakeKv;
  readonly bus: CommissioningBus;
  /** The bus of `busIndex` 1. */
  readonly other: CommissioningBus;
}

/** A started driver with two buses; no gear is saved unless `records` says so. */
export async function commissioningRig(options?: {
  readonly records?: Readonly<Record<string, Value>>;
  /** Puts gears on the buses before the driver starts. */
  readonly prepare?: (bus: CommissioningBus, other: CommissioningBus) => void;
}): Promise<CommissioningRig> {
  const bus = new CommissioningBus();
  const other = new CommissioningBus();
  const kv = new FakeKv(options?.records ?? {});
  options?.prepare?.(bus, other);
  const rig = await startedRig({ factory: new RigFactory({ 0: bus, 1: other }), kv });
  await rig.settle();
  bus.clear();
  other.clear();
  return { rig, kv, bus, other };
}

/** Calls a method of `commissioning`, and lets time pass for any wait inside it. */
export async function commission(
  rig: Rig,
  method: string,
  args: Request['payload'],
): Promise<Response> {
  let response: Response | undefined;
  const call = rig.call(`commissioning.${method}`, args).then((r) => (response = r));
  await rig.settle();
  // 30 s at most, well inside the 15 minutes of a session.
  for (let step = 0; step < 300 && response === undefined; step += 1) await pass(rig, 100);
  if (response === undefined) throw new Error(`\`${method}\` did not answer`);
  return call;
}

/** Throws unless the call failed with this kind of the driver's own vocabulary. */
export function expectRefusal(response: Response, kind: string): void {
  if (response.ok) throw new Error(`expected \`${kind}\`, got ${JSON.stringify(response.body)}`);
  const { error } = response;
  if (error.kind !== 'domain-error' || error.domainErrorKind !== kind) {
    throw new Error(`expected \`${kind}\`, got ${JSON.stringify(error)}`);
  }
}

/** The failures a frame can have, and what the caller of the method gets. */
export const FAILURES = [
  {
    failure: 'unreachable',
    outcome: { ok: false, kind: 'unreachable', detail: 'line down' },
    error: { kind: 'unreachable' },
  },
  {
    failure: 'timeout',
    outcome: { ok: false, kind: 'timeout', detail: 'no confirmation' },
    error: { kind: 'timeout' },
  },
  {
    failure: 'controller-error',
    outcome: {
      ok: false,
      kind: 'domain-error',
      domainErrorKind: 'controller-error',
      detail: 'refused',
    },
    error: { kind: 'domain-error', domainErrorKind: 'controller-error' },
  },
] as const;
