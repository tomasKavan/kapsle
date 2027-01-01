import { describe, expect, it } from 'vitest';

import { parseRigFile } from './parse-rig-file.js';
import type { RigFile } from './rig-file.js';

/** The sample of test-rig/02 §1. */
const SAMPLE = `
duts:
  MC.02:
    host: 192.0.2.2
    ssh: root
    ws: 8401
    sysfs: /run/unipi-plc/by-sys
    parts: [IE.02, IE.03]           # switched off together with it
    line: /dev/ttyNS0               # MC.02.MB.11
  MC.03: { host: 192.0.2.3, ssh: root, ws: 8401, sysfs: /run/unipi-plc/by-sys, parts: [] }

cuts:                               # part: the contact it is fed through
  MC.02: MC.01.RO.08.NC
  IE.03: IE.01.RO.01.NC
  TH.02: MC.01.RO.03.NC
  PS.04: MC.01.RO.05.NC

dali:                               # which controller has the bus
  DL.01: MC.01.RO.04.NC
  DL.04: MC.01.RO.04.NO

wires:                              # host ↔ DUT
  - { from: MC.01.RO.01.NO, to: MC.02.DI.12 }
  - { from: MC.01.RO.01.NC, to: MC.03.DI.12 }
  - { from: MC.02.RO.21, to: MC.01.DI.01 }
  - { from: MC.03.RO.21, to: MC.01.DI.01 }
  - { from: MC.02.DO.11, to: MC.01.DI.08, invert: true }
  - { from: MC.01.AO.01, to: MC.02.AI.11, tolerance: 0.1 }

loops:                              # both ends on one DUT
  - { from: IE.03.RO.01, to: IE.03.DI.12 }
  - { from: MC.02.AO.21, to: MC.02.AI.22, tolerance: 0.1 }

calibration:
  MC.01.AI.01: { gain: 1.0, offset: 0.0 }
`;

interface WireText {
  from: string;
  to: string;
  invert?: boolean;
  tolerance?: number;
}

const dut = (last: number, parts: string[]) => ({
  host: `192.0.2.${String(last)}`,
  ssh: 'root',
  ws: 8401,
  sysfs: '/run/unipi-plc/by-sys',
  parts,
});

/** A correct file with no wires, as a value to change. */
function base() {
  const duts: Record<string, ReturnType<typeof dut>> = {
    'MC.02': dut(2, ['IE.02', 'IE.03']),
    'MC.03': dut(3, []),
  };
  const cuts: Record<string, string> = {
    'MC.02': 'MC.01.RO.08.NC',
    'MC.03': 'MC.01.RO.07.NC',
    'IE.02': 'MC.01.RO.06.NC',
    'IE.03': 'IE.01.RO.01.NC',
  };
  const dali: Record<string, string> = { 'DL.01': 'MC.01.RO.04.NC', 'DL.04': 'MC.01.RO.04.NO' };
  const wires: WireText[] = [];
  const loops: WireText[] = [];
  const calibration: Record<string, { gain: number; offset: number }> = {};
  return { duts, cuts, dali, wires, loops, calibration };
}

/** JSON is YAML too. */
const parse = (file: ReturnType<typeof base>) => parseRigFile(JSON.stringify(file));

function accepted(file: ReturnType<typeof base>): RigFile {
  const parsed = parse(file);
  if (!parsed.ok) throw new Error(`refused: ${parsed.problems.join('\n')}`);
  return parsed.value;
}

function problemsOf(file: ReturnType<typeof base>): readonly string[] {
  const parsed = parse(file);
  return parsed.ok ? [] : parsed.problems;
}

/** One of the problems holds all of `parts`. */
function expectProblem(problems: readonly string[], ...parts: string[]): void {
  expect(
    problems.filter((line) => parts.every((part) => line.includes(part))),
    `a problem with ${parts.join(' and ')} in:\n${problems.join('\n')}`,
  ).not.toHaveLength(0);
}

describe('parseRigFile', () => {
  it('[test-rig/02 §1] the sample is accepted', () => {
    const parsed = parseRigFile(SAMPLE);

    expect(parsed).toMatchObject({
      ok: true,
      value: {
        duts: {
          'MC.02': { host: '192.0.2.2', ws: 8401, parts: ['IE.02', 'IE.03'], line: '/dev/ttyNS0' },
          'MC.03': { host: '192.0.2.3', ssh: 'root', parts: [] },
        },
        cuts: { 'MC.02': 'MC.01.RO.08.NC', 'PS.04': 'MC.01.RO.05.NC' },
        dali: { 'DL.01': 'MC.01.RO.04.NC', 'DL.04': 'MC.01.RO.04.NO' },
        loops: [
          { from: 'IE.03.RO.01', to: 'IE.03.DI.12' },
          { from: 'MC.02.AO.21', to: 'MC.02.AI.22', tolerance: 0.1 },
        ],
        calibration: { 'MC.01.AI.01': { gain: 1, offset: 0 } },
      },
    });
  });

  it('[test-rig/02 §1] `invert` is false unless the wire says it', () => {
    const file = base();
    file.wires.push(
      { from: 'MC.02.RO.21', to: 'MC.01.DI.01' },
      { from: 'MC.02.DO.11', to: 'MC.01.DI.08', invert: true },
    );

    expect(accepted(file).wires.map((wire) => wire.invert)).toEqual([false, true]);
  });

  it('[basics/02 §1.4] the accepted file is frozen', () => {
    const file = base();
    file.wires.push({ from: 'MC.02.RO.21', to: 'MC.01.DI.01' });

    const value = accepted(file);

    expect([value, value.duts['MC.02'].parts, value.wires, value.wires[0]]).toSatisfy(
      (parts: unknown[]) => parts.every((part) => Object.isFrozen(part)),
    );
  });

  it.each([
    ['broken YAML', 'duts: ['],
    ['an empty file', ''],
    ['a file with no wires and no DUTs', 'loops: []'],
  ])('[basics/02 §3.1] %s is a problem, not an exception', (_, text) => {
    const parsed = parseRigFile(text);

    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? [] : parsed.problems).not.toHaveLength(0);
  });
});

describe('parseRigFile: the form of a name', () => {
  type File = ReturnType<typeof base>;

  it.each<[string, string, (file: File) => void]>([
    ['duts', 'MC.3', (file) => (file.duts = { 'MC.02': dut(2, []), 'MC.3': dut(3, []) })],
    ['duts', 'IE.3', (file) => (file.duts['MC.02'] = dut(2, ['IE.02', 'IE.3']))],
    ['cuts', 'TH.2', (file) => (file.cuts['TH.2'] = 'MC.01.RO.03.NC')],
    ['cuts', 'MC.01.RO.3.NC', (file) => (file.cuts['TH.02'] = 'MC.01.RO.3.NC')],
    ['dali', 'MC.01.RO.4.NO', (file) => (file.dali['DL.04'] = 'MC.01.RO.4.NO')],
    [
      'calibration',
      'MC.01.AI.1',
      (file) => (file.calibration['MC.01.AI.1'] = { gain: 1, offset: 0 }),
    ],
  ])(
    '[test-rig/02 §1] in `%s` a malformed name is refused and named: %s',
    (entry, name, change) => {
      const file = base();
      change(file);

      expectProblem(problemsOf(file), entry, name);
    },
  );

  it.each<[string, WireText]>([
    ['MC.01.RO.1.NO', { from: 'MC.01.RO.1.NO', to: 'MC.02.DI.12' }],
    ['MC.02.DI.2', { from: 'MC.01.RO.02.NO', to: 'MC.02.DI.2' }],
  ])('[test-rig/02 §1] in `wires` a malformed name is refused and named: %s', (name, wire) => {
    const file = base();
    file.wires.push({ from: 'MC.02.RO.21', to: 'MC.01.DI.01' }, wire);

    expectProblem(problemsOf(file), 'wires[1]', name);
  });

  it.each<[string, WireText]>([
    ['IE.03.RO.1', { from: 'IE.03.RO.1', to: 'IE.03.DI.12' }],
    ['IE.03.DI.112', { from: 'IE.03.RO.01', to: 'IE.03.DI.112' }],
  ])('[test-rig/02 §1] in `loops` a malformed name is refused and named: %s', (name, loop) => {
    const file = base();
    file.loops.push({ from: 'IE.03.RO.08', to: 'IE.03.DI.09' }, loop);

    expectProblem(problemsOf(file), 'loops[1]', name);
  });
});

describe('parseRigFile: each end is used once', () => {
  it.each<[string, string, WireText, WireText]>([
    [
      'an input of a DUT',
      'MC.02.DI.12',
      { from: 'MC.01.RO.01.NO', to: 'MC.02.DI.12' },
      { from: 'MC.01.RO.02.NO', to: 'MC.02.DI.12' },
    ],
    [
      'an output of a DUT',
      'MC.02.RO.21',
      { from: 'MC.02.RO.21', to: 'MC.01.DI.01' },
      { from: 'MC.02.RO.21', to: 'MC.01.DI.02' },
    ],
  ])('[test-rig/02 §1] %s in two wires is refused', (_, end, first, second) => {
    const file = base();
    file.wires.push(first, second);

    expectProblem(problemsOf(file), 'wires[', end);
  });

  it('[test-rig/02 §1] an end in a wire and in a loop is refused', () => {
    const file = base();
    file.wires.push({ from: 'MC.02.RO.21', to: 'MC.01.DI.01' });
    file.loops.push({ from: 'MC.02.RO.21', to: 'MC.02.DI.22' });

    const problems = problemsOf(file);

    expectProblem(problems, 'MC.02.RO.21');
    expect(problems.join('\n')).toMatch(/wires\[0\]|loops\[0\]/);
  });

  it.each([
    ['cut', 'MC.01.RO.08.NC'],
    ['DALI contact', 'MC.01.RO.04.NO'],
  ])('[test-rig/02 §1] a %s that is also in a wire is refused', (_, contact) => {
    const file = base();
    file.wires.push({ from: contact, to: 'MC.02.DI.12' });

    const problems = problemsOf(file);

    expectProblem(problems, contact);
    expect(problems.join('\n')).toMatch(/wires\[0\]|cuts|dali/);
  });

  it.each([
    ['of the DUTs', 'MC.02.RO.21', 'MC.03.RO.21'],
    ['of an extension of one and of the other', 'IE.02.RO.01', 'MC.03.RO.214'],
  ])('[test-rig/02 §1] one output of each DUT may share a host input: %s', (_, one, other) => {
    const file = base();
    file.wires.push({ from: one, to: 'MC.01.DI.04' }, { from: other, to: 'MC.01.DI.04' });

    expect(accepted(file).wires).toHaveLength(2);
  });

  it.each([
    ['both its own', 'MC.02.RO.21', 'MC.02.RO.22'],
    ['one of its extension', 'MC.02.RO.21', 'IE.02.RO.01'],
  ])('[test-rig/02 §1] two outputs of one DUT at a host input are refused: %s', (_, one, other) => {
    const file = base();
    file.wires.push({ from: one, to: 'MC.01.DI.01' }, { from: other, to: 'MC.01.DI.01' });

    expectProblem(problemsOf(file), 'wires[', 'MC.01.DI.01');
  });

  it('[test-rig/02 §1] a host output may feed more than one input', () => {
    const file = base();
    file.wires.push(
      { from: 'MC.01.AO.01', to: 'MC.02.AI.11', tolerance: 0.1 },
      { from: 'MC.01.AO.01', to: 'MC.02.AI.21', tolerance: 0.1 },
    );

    expect(accepted(file).wires).toHaveLength(2);
  });
});

describe('parseRigFile: what a wire and a loop join', () => {
  it.each<[string, WireText]>([
    ['a relay output', { from: 'MC.02.RO.21', to: 'MC.01.DI.01', invert: true }],
    ['an analog output', { from: 'MC.02.AO.11', to: 'MC.01.AI.01', invert: true }],
    ['a relay of the host', { from: 'MC.01.RO.01.NO', to: 'MC.02.DI.12', invert: true }],
  ])('[test-rig/02 §1] `invert` on %s is refused', (_, wire) => {
    const file = base();
    file.wires.push(wire);

    expectProblem(problemsOf(file), 'wires[0]');
  });

  it('[test-rig/02 §1] a wire without an end at the host is refused', () => {
    const file = base();
    file.wires.push({ from: 'MC.02.RO.24', to: 'MC.02.DI.22' });

    expectProblem(problemsOf(file), 'wires[0]');
  });

  it.each([
    ['from one DUT to the other', 'MC.02.RO.24', 'MC.03.DI.38'],
    ['from an extension to the other DUT', 'IE.02.RO.02', 'MC.03.DI.38'],
  ])('[test-rig/02 §1] a loop over two DUTs is refused: %s', (_, from, to) => {
    const file = base();
    file.loops.push({ from, to });

    expectProblem(problemsOf(file), 'loops[0]');
  });
});
