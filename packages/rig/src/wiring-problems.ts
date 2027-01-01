import { dutOf } from './dut-of.js';
import { HOST_BOARDS } from './host-boards.js';
import { nameParts } from './name-parts.js';
import type { Name } from './name.js';
import { relayContact } from './relay-contact.js';
import type { Loop, RigFile, Wire } from './rig-file.js';

/** One place in the file that uses a wire end. */
interface Use {
  /** E.g. `wires[3]`. */
  readonly entry: string;
  readonly end: Name;
  readonly wire?: Wire;
}

const atHost = (name: Name) => HOST_BOARDS.includes(nameParts(name).component);

/** What the wires, loops and contacts of a file break of test-rig/02 §1, one line each. */
export function wiringProblems(file: RigFile): readonly string[] {
  return [
    ...file.wires.flatMap((wire, i) => wireProblems(file, wire, `wires[${String(i)}]`)),
    ...file.loops.flatMap((loop, i) => loopProblems(file, loop, `loops[${String(i)}]`)),
    ...reuseProblems(file),
  ];
}

function wireProblems(file: RigFile, wire: Wire, entry: string): string[] {
  const { from, to } = wire;
  const problems = directionProblems(wire, entry);
  const far = atHost(from) ? to : from;
  if (atHost(from) === atHost(to) || dutOf(file.duts, far) === undefined) {
    problems.push(`${entry}: ${from} → ${to} does not join the host and a DUT`);
  }
  if (atHost(from) && nameParts(from).signal === 'RO' && relayContact(from) === undefined) {
    problems.push(`${entry}: ${from} does not say which contact, NO or NC`);
  }
  if (wire.invert && nameParts(from).signal !== 'DO') {
    problems.push(`${entry}: invert is only for a digital output, not for ${from}`);
  }
  return problems;
}

function loopProblems(file: RigFile, loop: Loop, entry: string): string[] {
  const problems = directionProblems(loop, entry);
  const dut = dutOf(file.duts, loop.from);
  if (dut === undefined || dut !== dutOf(file.duts, loop.to)) {
    problems.push(`${entry}: ${loop.from} → ${loop.to} does not stay on one DUT`);
  }
  return problems;
}

function directionProblems({ from, to }: Loop, entry: string): string[] {
  const output = nameParts(from).signal;
  const input = nameParts(to).signal;
  const digital = (output === 'RO' || output === 'DO') && input === 'DI';
  const analog = output === 'AO' && input === 'AI';
  return digital || analog
    ? []
    : [`${entry}: ${from} → ${to} is not an output and an input of its kind`];
}

/** Each end is used once, except the host ends that `mayShare` allows. */
function reuseProblems(file: RigFile): string[] {
  const uses = usesOf(file);
  return uses.flatMap((use, i) => {
    const clash = uses
      .slice(0, i)
      .find((earlier) => earlier.end === use.end && !mayShare(file, earlier, use));
    return clash === undefined
      ? []
      : [`${use.entry}: ${use.end} is already used in ${clash.entry}`];
  });
}

function usesOf(file: RigFile): Use[] {
  const contacts = (section: string, of: Readonly<Record<Name, Name>>) =>
    Object.entries(of).map(([key, end]): Use => ({ entry: `${section}.${key}`, end }));
  return [
    ...contacts('cuts', file.cuts),
    ...contacts('dali', file.dali),
    ...file.wires.flatMap((wire, i) =>
      [wire.from, wire.to].map((end): Use => ({ entry: `wires[${String(i)}]`, end, wire })),
    ),
    ...file.loops.flatMap((loop, i) =>
      [loop.from, loop.to].map((end): Use => ({ entry: `loops[${String(i)}]`, end })),
    ),
  ];
}

/** A host output feeds more than one input; a host input is shared by one output of each DUT. */
function mayShare(file: RigFile, one: Use, other: Use): boolean {
  if (one.wire === undefined || other.wire === undefined || !atHost(one.end)) return false;
  if (one.wire.from === one.end) return other.wire.from === one.end;
  return dutOf(file.duts, one.wire.from) !== dutOf(file.duts, other.wire.from);
}
