import { STOP_KAPSLE_COMMAND, UNIT_NOT_LOADED } from './dut-commands.js';
import { DutEnds } from './dut-ends.js';
import type { DutName } from './dut-name.js';
import { dutOf } from './dut-of.js';
import type { DutSsh } from './dut-ssh.js';
import { HOST_ANALOG_IN, HOST_BOARDS, HOST_RELAYS } from './host-boards.js';
import type { HostIo } from './host-io.js';
import { isOfHost } from './is-of-host.js';
import { nameParts } from './name-parts.js';
import type { Name } from './name.js';
import { oneLine } from './one-line.js';
import type { Fault, Outcome, PartFault } from './outcome.js';
import { poll } from './poll.js';
import { relayContact } from './relay-contact.js';
import { RigError } from './rig-error.js';
import type { Loop, RigFile, Wire } from './rig-file.js';
import type { Rig } from './rig.js';
import type { SelfCheck, SelfCheckFailure } from './self-check.js';

/** The unit may take 30 s to stop (`TimeoutStopSec`, basics/01 §3.2.2); the rest is the login. */
const STOP_DEADLINE_MS = 45_000;

/** How long an input may take to follow. Our own choice: a generous upper bound (test-rig/02 §4). */
const FOLLOW_DEADLINE_MS = 5_000;

/** Between two reads. Not a protocol value: it only limits their number. */
const READ_PAUSE_MS = 100;

/** Two voltages, so an input that stands still is seen. Both are also in `rig04` (test-rig/02 §4.1). */
const TEST_VOLTS: readonly number[] = [2.5, 9];

/** What the check moves the rig with. */
export interface CheckDeps {
  readonly rig: Pick<Rig, 'drive' | 'read'>;
  readonly io: HostIo;
  readonly ssh: DutSsh;
  /** `Rig.use()`, but it switches the relays with `relay`. */
  readonly use: (dut: DutName, relay: HostIo['relay']) => Promise<void>;
  /** What `Rig.reset()` does now, one step per output. */
  readonly resetSteps: () => readonly ResetStep[];
}

/** Puts one output of the host to 0. */
export interface ResetStep {
  readonly output: Name;
  readonly run: () => Promise<void>;
}

/** A wire or a loop. */
type Link = Loop & Partial<Pick<Wire, 'invert'>>;

/** The self-check of test-rig/02 §3, as `Rig.selfCheck()` describes it. */
export async function checkRig(file: RigFile, deps: CheckDeps): Promise<SelfCheck> {
  const failures: SelfCheckFailure[] = [];
  /** A part of the host is reported once, however many wires it has. */
  const report = (fault: Fault, link?: Link) => {
    const failure = failureOf(fault, link);
    const isKnown =
      failure.kind === 'host' &&
      failures.some((each) => each.kind === 'host' && each.part === failure.part);
    if (!isKnown) failures.push(failure);
  };

  for (const fault of await brokenChips(file, deps.io)) report(fault);
  // Without a chip the wires cannot be judged, and a cut may not work.
  if (failures.length === 0) {
    for (const dut of ['MC.02', 'MC.03'] as const) {
      const fault = (await bringUp(dut, deps)) ?? (await stopKapsle(dut, deps.ssh));
      if (fault === undefined) await checkLinks(file, dut, deps, report);
      else report(fault);
    }
  }
  for (const { output, run } of deps.resetSteps()) {
    const done = await onHost(output, run);
    if (!done.ok) report(done.fault);
  }
  return failures.length === 0 ? { ok: true } : { ok: false, failures };
}

/** Asks each chip of the host once. */
async function brokenChips(file: RigFile, io: HostIo): Promise<readonly PartFault[]> {
  const cuts = Object.values(file.cuts).map((contact) => relayContact(contact)?.relay);
  const faults: PartFault[] = [];
  for (const board of HOST_BOARDS) {
    // Not a cut: a DUT may be running.
    const relay = HOST_RELAYS.find((name) => isPartOf(board, name) && !cuts.includes(name));
    if (relay === undefined) continue;
    const answer = await onHost(relay, () => io.relay(relay, false));
    if (!answer.ok) faults.push(answer.fault);
  }
  const answer = await onHost(HOST_ANALOG_IN, () => io.analogIn(HOST_ANALOG_IN));
  if (!answer.ok) faults.push(answer.fault);
  return faults;
}

const isPartOf = (component: Name, name: Name) => nameParts(name).component === component;

/** `use()` with its errors as values; a refused call still rejects. */
async function bringUp(dut: DutName, { io, use }: CheckDeps): Promise<PartFault | undefined> {
  const faults: PartFault[] = [];
  try {
    await use(dut, async (relay, on) => {
      const done = await onHost(relay, () => io.relay(relay, on));
      if (done.ok) return;
      faults.push(done.fault);
      throw new Error(done.fault.reason);
    });
    return undefined;
  } catch (error) {
    if (faults[0] !== undefined) return faults[0];
    if (!(error instanceof RigError) || error.kind !== 'dut-silent') throw error;
    return { kind: 'dut', dut, reason: 'has power, but does not answer over SSH' };
  }
}

async function stopKapsle(dut: DutName, ssh: DutSsh): Promise<PartFault | undefined> {
  const answer = await ssh.run(dut, STOP_KAPSLE_COMMAND, STOP_DEADLINE_MS);
  if (answer.ok || (answer.kind === 'failed' && answer.code === UNIT_NOT_LOADED)) return undefined;
  const reason = oneLine(answer.kind === 'failed' ? answer.stderr : answer.message);
  return { kind: 'dut', dut, reason: `the service kapsle cannot be stopped: ${reason}` };
}

/** Every wire and loop of the DUT in use, until the DUT stops answering. */
async function checkLinks(
  file: RigFile,
  dut: DutName,
  deps: CheckDeps,
  report: (fault: Fault, link: Link) => void,
): Promise<void> {
  const ends = new DutEnds(deps.ssh, dut, file.duts[dut]);
  const links: readonly Link[] = [...file.wires, ...file.loops];
  for (const link of links) {
    if (dutOf(file.duts, isOfHost(link.from) ? link.to : link.from) !== dut) continue;
    const mover = new LinkMover(link, ends, deps);
    const followed = await follows(link, mover);
    // Also after a fault: no output stays on.
    const rested = await mover.rest();
    const failed = [followed, rested].find(({ ok }) => !ok);
    if (failed === undefined || failed.ok) continue;
    report(failed.fault, link);
    if (failed.fault.kind === 'dut') return;
  }
}

/** Moves the output of a link, and waits each time until its input follows. */
async function follows(link: Link, mover: LinkMover): Promise<Outcome<unknown>> {
  const isAnalog = nameParts(link.from).signal === 'AO';
  const tolerance = isAnalog ? link.tolerance : 0;
  if (tolerance === undefined) return wireFault('has no tolerance in rig.yaml');

  // Before the output moves, so an input that needs a mode has it.
  const before = await mover.read();
  if (!before.ok) return before;
  for (const value of isAnalog ? TEST_VOLTS : [1, 0]) {
    const written = await mover.write(value);
    if (!written.ok) return written;
    const isRight = (actual: number) => Math.abs(actual - value) <= tolerance;
    const input = await readUntil(mover, isRight);
    if (!input.ok) return input;
    if (!isRight(input.value)) {
      return wireFault(deviation(input.value, value, isAnalog, link.invert));
    }
  }
  return before;
}

/** Reads the input until it is right or cannot be read; at the deadline, what it was last. */
async function readUntil(
  mover: LinkMover,
  isRight: (value: number) => boolean,
): Promise<Outcome<number>> {
  const reads: Outcome<number>[] = [];
  await poll(performance.now() + FOLLOW_DEADLINE_MS, READ_PAUSE_MS, async () => {
    const input = await mover.read();
    reads.push(input);
    return !input.ok || isRight(input.value);
  });
  return reads.at(-1) ?? wireFault('was not read in time');
}

/** @param invert the text then says what the input itself shows */
function deviation(actual: number, wanted: number, isAnalog: boolean, invert = false): string {
  if (isAnalog) return `${String(Number(actual.toFixed(2)))} V, not ${String(wanted)} V`;
  return `stays ${String(invert ? 1 - actual : actual)}`;
}

/** Both ends of a link, whichever side they are on. A value is 0 or 1, or volts. */
class LinkMover {
  readonly #link: Link;
  readonly #ends: DutEnds;
  readonly #deps: CheckDeps;

  constructor(link: Link, ends: DutEnds, deps: CheckDeps) {
    this.#link = link;
    this.#ends = ends;
    this.#deps = deps;
  }

  /** The input, as its output should be: not inverted, and calibrated. */
  async read(): Promise<Outcome<number>> {
    const { from, to } = this.#link;
    if (!isOfHost(to)) return this.#ends.read(to);
    return onHost(to, async () => Number(await this.#deps.rig.read(from)));
  }

  async write(value: number): Promise<Outcome<unknown>> {
    const { from, to } = this.#link;
    if (!isOfHost(from)) return this.#ends.write(from, value);
    const driven = relayContact(from) === undefined ? value : value === 1;
    return onHost(from, () => this.#deps.rig.drive(to, driven));
  }

  /** The output to 0. A relay of the host goes off, also when its contact is then closed. */
  async rest(): Promise<Outcome<unknown>> {
    const { from } = this.#link;
    const relay = relayContact(from)?.relay;
    if (relay === undefined) return this.write(0);
    return onHost(relay, () => this.#deps.io.relay(relay, false));
  }
}

/** Runs a call of `HostIo`; its error becomes a fault of the board of a relay, or of the end. */
async function onHost<T>(end: Name, work: () => Promise<T>): Promise<Outcome<T, PartFault>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    // Not the hardware: a call that makes no sense.
    if (error instanceof RigError) throw error;
    const { component, signal } = nameParts(end);
    const reason = oneLine(error instanceof Error ? error.message : String(error));
    return { ok: false, fault: { kind: 'host', part: signal === 'RO' ? component : end, reason } };
  }
}

function wireFault(reason: string): Outcome<never> {
  return { ok: false, fault: { kind: 'wire', reason } };
}

function failureOf(fault: Fault, link?: Link): SelfCheckFailure {
  const { reason } = fault;
  switch (fault.kind) {
    case 'host':
      return { kind: 'host', part: fault.part, text: `${fault.part}: ${reason}` };
    case 'dut':
      return { kind: 'dut', dut: fault.dut, text: `${fault.dut}: ${reason}` };
    case 'wire': {
      if (link === undefined) throw new Error(`a fault of no wire: ${reason}`);
      const { from, to } = link;
      return { kind: 'wire', from, to, text: `${from} → ${to}: ${reason}` };
    }
  }
}
