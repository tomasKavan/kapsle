import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRig } from './create-rig.js';
import {
  mbpollCommand,
  readFileCommand,
  writeFileCommand,
  type MbpollTarget,
} from './dut-commands.js';
import type { DutName } from './dut-name.js';
import type { DutSsh, SshResult } from './dut-ssh.js';
import type { Name } from './name.js';
import { parseRigFile } from './parse-rig-file.js';
import type { RigFile } from './rig-file.js';
import type { SelfCheck } from './self-check.js';
import { SHUTDOWN_COMMAND } from './shutdown-command.js';
import { FakeDutSsh, FakeHostIo, FakeRigWires, type FakeRigCall } from './testing/index.js';

/** Every wire and loop of the rig: 35 and 16. */
const EXAMPLE = example();
const LINKS = [...EXAMPLE.wires, ...EXAMPLE.loops];

const DUTS: readonly DutName[] = ['MC.02', 'MC.03'];
const SYSFS = '/run/unipi-plc/by-sys';
const LINE = '/dev/ttyNS0';

/** The cut relays that are on while only this DUT has power (test-rig/01 §2.2). */
const CUTS_OF_USE: Readonly<Record<DutName, readonly Name[]>> = {
  'MC.02': ['MC.01.RO.07'],
  'MC.03': ['IE.01.RO.01', 'MC.01.RO.06', 'MC.01.RO.08'],
};
const CUT_RELAYS = Object.values(CUTS_OF_USE).flat();

const FAILED: SshResult = { ok: false, kind: 'failed', code: 1, stdout: '', stderr: 'no' };

/** Far longer than the check of a rig where every wire is broken. */
const MAX_MINUTES = 120;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function example(): RigFile {
  const url = new URL('../../../tests/e2e/rig/rig.example.yaml', import.meta.url);
  const parsed = parseRigFile(readFileSync(url, 'utf8'));
  if (!parsed.ok) throw new Error(`refused: ${parsed.problems.join('\n')}`);
  return parsed.value;
}

const isOfHost = (name: Name) => /^(?:MC\.01|IE\.01)\./.test(name);

/** The extensions of the file are all on MC.02. */
const dutOfName = (name: Name): DutName => (name.startsWith('MC.03.') ? 'MC.03' : 'MC.02');

const other = (dut: DutName): DutName => (dut === 'MC.02' ? 'MC.03' : 'MC.02');

/** The outputs on the side of the DUTs, or of one DUT. */
function dutOutputs(dut?: DutName): Name[] {
  return LINKS.map(({ from }) => from)
    .filter((from) => !isOfHost(from) && (dut === undefined || dutOfName(from) === dut))
    .toSorted();
}

function setup(opts: { file?: RigFile; delayMs?: number } = {}) {
  const { file = EXAMPLE, delayMs = 0 } = opts;
  const calls: FakeRigCall[] = [];
  const io = new FakeHostIo({ calls });
  const ssh = new FakeDutSsh({ io, calls, duts: file.duts });
  const wires = new FakeRigWires({ file, io, ssh, delayMs });

  /** Each time an output of a DUT went on, with what was true at that moment. */
  const moves: { name: Name; isUp: boolean; otherIsUp: boolean; kapsleRuns: boolean }[] = [];
  ssh.onOutput((name, value) => {
    if (value === false || value === 0) return;
    const dut = dutOfName(name);
    moves.push({
      name,
      isUp: ssh.isUp(dut),
      otherIsUp: ssh.isUp(other(dut)),
      kapsleRuns: ssh.kapsleRuns(dut),
    });
  });

  /** The outputs that were on when a DUT was shut down: the power cut would hide them. */
  const onAtShutdown: Name[] = [];
  const watched: DutSsh = {
    run: (dut, command, deadlineMs) => {
      if (command === SHUTDOWN_COMMAND) onAtShutdown.push(...ssh.outputsOn);
      // The fake needs no deadline.
      expect(deadlineMs).toBeGreaterThan(0);
      return ssh.run(dut, command);
    },
  };
  const rig = createRig(file, { io, ssh: watched });

  /** `work` to its end. */
  const finish = async <T>(work: Promise<T>): Promise<T> => {
    const state = { isSettled: false };
    const settle = () => {
      state.isSettled = true;
    };
    work.then(settle, settle);
    for (let minute = 0; minute < MAX_MINUTES; minute++) {
      await vi.advanceTimersByTimeAsync(60_000);
      if (state.isSettled) return work;
    }
    throw new Error(`no end after ${String(MAX_MINUTES)} minutes`);
  };

  return {
    calls,
    io,
    ssh,
    wires,
    moves,
    onAtShutdown,
    use: (dut: DutName) => finish(rig.use(dut)),
    selfCheck: () => finish(rig.selfCheck()),
    moved: () => [...new Set(moves.map(({ name }) => name))].toSorted(),
    commands: (dut: DutName) =>
      calls.flatMap((call) => (call.op === 'ssh' && call.dut === dut ? [call.command] : [])),
  };
}

const failuresOf = (check: SelfCheck) => (check.ok ? [] : check.failures);

const textsOf = (check: SelfCheck) =>
  failuresOf(check)
    .map(({ text }) => text)
    .toSorted();

/** What is broken, each once: `host IE.05`, `dut MC.02` or `wire MC.02.RO.22 → MC.01.DI.02`. */
function faults(check: SelfCheck): string[] {
  const names = failuresOf(check).map((failure) => {
    if (failure.kind === 'host') return `host ${failure.part}`;
    if (failure.kind === 'dut') return `dut ${failure.dut}`;
    return `wire ${failure.from} → ${failure.to}`;
  });
  return [...new Set(names)].toSorted();
}

/** All relays of a board: its chip does not answer. */
function breakBoard(io: FakeHostIo, board: Name): void {
  for (let n = 1; n <= 8; n++) io.fail(`${board}.RO.0${String(n)}`, Infinity);
}

function breakAnalogChip(io: FakeHostIo): void {
  io.fail('MC.01.AI.01', Infinity);
  io.fail('MC.01.AI.02', Infinity);
}

/** The position of the first command that is `command`, or holds it; it must be there. */
function firstIndex(commands: readonly string[], command: string): number {
  const index = commands.findIndex((each) => each.includes(command));
  expect(index, command).not.toBe(-1);
  return index;
}

describe('the whole rig', () => {
  it('[test-rig/02 §3] a rig without a fault is ok, and every output of both DUTs was moved', async () => {
    const { moved, selfCheck } = setup();

    expect(await selfCheck()).toEqual({ ok: true });

    expect(moved()).toEqual(dutOutputs());
  });

  it('[test-rig/02 §3] every wire and every loop is checked: all 51 broken, all 51 named', async () => {
    const { selfCheck, wires } = setup();
    for (const { from, to } of LINKS) wires.break(from, to);

    const check = await selfCheck();

    expect(LINKS).toHaveLength(51);
    expect(faults(check)).toEqual(LINKS.map(({ from, to }) => `wire ${from} → ${to}`).toSorted());
  });

  it('[test-rig/02 §3] both DUTs are checked, each only after its `use()`', async () => {
    const { moves, selfCheck } = setup();

    await selfCheck();

    expect(new Set(moves.map(({ name }) => dutOfName(name)))).toEqual(new Set(DUTS));
    expect(moves.filter(({ isUp, otherIsUp }) => !isUp || otherIsUp)).toEqual([]);
  });

  it('[test-rig/02 §3] an end that follows a little later is no failure', async () => {
    const { selfCheck } = setup({ delayMs: 200 });

    expect(await selfCheck()).toEqual({ ok: true });
  });
});

describe('the chips of the host', () => {
  it.each(['MC.01', 'IE.01', 'IE.05'])(
    '[test-rig/02 §3] the relay chip of %s does not answer: it is named',
    async (board) => {
      const { io, selfCheck } = setup();
      breakBoard(io, board);

      const check = await selfCheck();

      expect(faults(check)).toEqual([`host ${board}`]);
      expect(textsOf(check)[0]).toContain(board);
    },
  );

  it('[test-rig/02 §3] the analog chip does not answer: it is named', async () => {
    const { io, selfCheck } = setup();
    breakAnalogChip(io);

    const check = await selfCheck();

    expect(faults(check)).toContainEqual(expect.stringMatching(/^host MC\.01\.AI\.0[12]$/));
    expect(textsOf(check)[0]).toContain('MC.01.AI.0');
  });

  it.each<[string, (io: FakeHostIo) => void]>([
    [
      'relay',
      (io) => {
        breakBoard(io, 'IE.01');
      },
    ],
    ['analog', breakAnalogChip],
  ])('[test-rig/02 §3] a broken %s chip is not reported as broken wires', async (_, breakChip) => {
    const { io, selfCheck } = setup();
    breakChip(io);

    const kinds = failuresOf(await selfCheck()).map(({ kind }) => kind);

    expect(new Set(kinds)).toEqual(new Set(['host']));
  });

  it.each(DUTS)(
    '[test-rig/02 §3] after use(%s), the check of the chips moves no cut, not for a moment',
    async (dut) => {
      const { calls, io, selfCheck, use } = setup();
      await use(dut);
      const cutsOn = CUTS_OF_USE[dut];
      calls.length = 0;

      await selfCheck();

      // The chips come first; the first SSH command belongs to the DUTs.
      const before = calls.slice(
        0,
        calls.findIndex(({ op }) => op === 'ssh'),
      );
      const relays = before.filter((call) => call.op === 'relay');
      const boards = relays.map(({ name }) => name.slice(0, 'MC.01'.length));
      expect(new Set(boards)).toEqual(new Set(['MC.01', 'IE.01', 'IE.05']));
      expect(before.map(({ op }) => op)).toContain('analogIn');
      expect(
        relays.filter(({ name, on }) => CUT_RELAYS.includes(name) && on !== cutsOn.includes(name)),
      ).toEqual([]);
      expect(io.relaysOn).not.toEqual([]);
    },
  );

  it.each(['MC.01.DI.03', 'MC.01.AO.01'])(
    '[test-rig/02 §3] %s fails in the middle: reported as a part of the host, not as a wire',
    async (part) => {
      const { io, selfCheck } = setup();
      io.fail(part, Infinity);

      const check = await selfCheck();

      expect(faults(check)).toEqual([`host ${part}`]);
      expect(textsOf(check)[0]).toContain(part);
    },
  );
});

describe('the DUT', () => {
  it.each(DUTS)(
    '[test-rig/02 §3] %s does not answer over SSH: it is named, its wires are not; the other is checked',
    async (dut) => {
      const { moved, selfCheck, ssh } = setup();
      ssh.silence(dut);
      ssh.setBoot(dut, 'never');

      const check = await selfCheck();

      expect(faults(check)).toEqual([`dut ${dut}`]);
      expect(textsOf(check)[0]).toContain(dut);
      expect(moved()).toEqual(dutOutputs(other(dut)));
    },
  );

  it.each(DUTS)(
    '[test-rig/02 §3] %s stops answering in the middle: reported as the DUT, not as broken wires',
    async (dut) => {
      const { moved, selfCheck, ssh } = setup();
      ssh.onOutput((name, value) => {
        if (name === `${dut}.RO.22` && value === true) ssh.silence(dut);
      });

      const check = await selfCheck();

      expect(faults(check)).toEqual([`dut ${dut}`]);
      expect(moved()).toEqual(expect.arrayContaining(dutOutputs(other(dut))));
    },
  );

  it('[test-rig/02 §3] the service `kapsle` is stopped on each DUT before its first output moves', async () => {
    const { moves, selfCheck, ssh } = setup();
    for (const dut of DUTS) ssh.installKapsle(dut);

    expect(await selfCheck()).toEqual({ ok: true });

    expect(new Set(moves.map(({ name }) => dutOfName(name)))).toEqual(new Set(DUTS));
    expect(moves.filter(({ kapsleRuns }) => kapsleRuns)).toEqual([]);
  });

  it.each(DUTS)(
    '[test-rig/02 §3] no service `kapsle` on %s is no failure; the other one is stopped',
    async (dut) => {
      const { moves, selfCheck, ssh } = setup();
      ssh.installKapsle(other(dut));

      expect(await selfCheck()).toEqual({ ok: true });

      expect(moves.filter(({ kapsleRuns }) => kapsleRuns)).toEqual([]);
    },
  );
});

describe('a broken wire', () => {
  it('[test-rig/02 §3] DUT → host: `MC.02.RO.22 → MC.01.DI.02: stays 0`, and no other wire', async () => {
    const { selfCheck, wires } = setup();
    wires.break('MC.02.RO.22', 'MC.01.DI.02');

    expect(await selfCheck()).toEqual({
      ok: false,
      failures: [
        {
          kind: 'wire',
          from: 'MC.02.RO.22',
          to: 'MC.01.DI.02',
          text: 'MC.02.RO.22 → MC.01.DI.02: stays 0',
        },
      ],
    });
  });

  it('[test-rig/02 §3] an input that is always lit: `stays 1`, for the wire of each DUT', async () => {
    const { selfCheck, wires } = setup();
    wires.hold('MC.01.DI.03', true);

    expect(textsOf(await selfCheck())).toEqual([
      'MC.02.RO.23 → MC.01.DI.03: stays 1',
      'MC.03.RO.23 → MC.01.DI.03: stays 1',
    ]);
  });

  it.each([
    ['host → DUT over NO', 'MC.01.RO.01.NO', 'MC.02.DI.12'],
    ['host → DUT over NC', 'IE.01.RO.05.NC', 'MC.03.DI.21'],
    ['a loop of a controller', 'MC.02.RO.24', 'MC.02.DI.22'],
    ['a loop of an extension', 'IE.03.RO.01', 'IE.03.DI.12'],
  ])('[test-rig/02 §3] %s is named', async (_, from, to) => {
    const { selfCheck, wires } = setup();
    wires.break(from, to);

    expect(textsOf(await selfCheck())).toEqual([`${from} → ${to}: stays 0`]);
  });

  it('[test-rig/02 §3] of an inverted digital output is named', async () => {
    const { selfCheck, wires } = setup();
    wires.break('MC.02.DO.11', 'MC.01.DI.08');

    const check = await selfCheck();

    expect(faults(check)).toEqual(['wire MC.02.DO.11 → MC.01.DI.08']);
    expect(textsOf(check)[0]).toMatch(/^MC\.02\.DO\.11 → MC\.01\.DI\.08: /);
  });

  it('[test-rig/02 §3] two swapped wires are both named', async () => {
    const { selfCheck, wires } = setup();
    wires.swap('MC.02.RO.21', 'MC.02.RO.22');

    expect(faults(await selfCheck())).toEqual([
      'wire MC.02.RO.21 → MC.01.DI.01',
      'wire MC.02.RO.22 → MC.01.DI.02',
    ]);
  });

  it('[test-rig/02 §3] two broken wires are both named: the first does not end the check', async () => {
    const { selfCheck, wires } = setup();
    wires.break('MC.01.RO.01.NO', 'MC.02.DI.12');
    wires.break('MC.03.RO.314', 'MC.03.DI.28');

    expect(faults(await selfCheck())).toEqual([
      'wire MC.01.RO.01.NO → MC.02.DI.12',
      'wire MC.03.RO.314 → MC.03.DI.28',
    ]);
  });
});

describe('an analog end', () => {
  /** The example with another tolerance for the one wire or loop that ends at `input`. */
  function withTolerance(input: Name, tolerance: number): RigFile {
    const change = <T extends { readonly to: Name }>(link: T) =>
      link.to === input ? { ...link, tolerance } : link;
    return { ...EXAMPLE, wires: EXAMPLE.wires.map(change), loops: EXAMPLE.loops.map(change) };
  }

  describe.each([
    ['a wire host → DUT', 'MC.01.AO.01', 'MC.02.AI.11'],
    ['a wire DUT → host', 'MC.02.AO.11', 'MC.01.AI.01'],
    ['a loop', 'MC.02.AO.21', 'MC.02.AI.22'],
  ])('of %s', (_, from, to) => {
    it.each([
      [0.1, 0.05],
      [0.1, -0.05],
      [0.3, 0.2],
      [0.3, -0.2],
    ])('[test-rig/02 §1] passes: tolerance %d V, off by %d V', async (tolerance, off) => {
      const { selfCheck, wires } = setup({ file: withTolerance(to, tolerance) });
      wires.distort(to, (volts) => Math.max(0, volts + off));

      expect(await selfCheck()).toEqual({ ok: true });
    });

    it.each([
      [0.1, 0.2],
      [0.1, -0.2],
      [0.3, 0.4],
      [0.3, -0.4],
    ])('[test-rig/02 §1] fails: tolerance %d V, off by %d V', async (tolerance, off) => {
      const { selfCheck, wires } = setup({ file: withTolerance(to, tolerance) });
      wires.distort(to, (volts) => Math.max(0, volts + off));

      const check = await selfCheck();

      expect(faults(check)).toEqual([`wire ${from} → ${to}`]);
      expect(textsOf(check)[0]).toContain(`${from} → ${to}: `);
    });
  });

  it('[test-rig/02 §1] an analog input of the host is compared after its calibration', async () => {
    const calibration = { ...EXAMPLE.calibration, 'MC.01.AI.01': { gain: 2, offset: -1 } };
    const file = { ...EXAMPLE, calibration };
    const corrected = setup({ file });
    corrected.wires.distort('MC.01.AI.01', (volts) => (volts + 1) / 2);
    const exact = setup({ file });

    expect(await corrected.selfCheck()).toEqual({ ok: true });
    // Measured right, so the calibration makes it wrong.
    expect(faults(await exact.selfCheck())).toEqual(['wire MC.02.AO.11 → MC.01.AI.01']);
  });
});

describe('afterwards', () => {
  type World = ReturnType<typeof setup>;

  it.each<[string, (world: World) => void, string[]]>([
    ['a good check', () => undefined, []],
    [
      'broken wires',
      ({ wires }) => {
        wires.break('MC.02.RO.22', 'MC.01.DI.02');
        wires.break('MC.03.RO.27', 'MC.03.DI.38');
        wires.break('MC.01.AO.01', 'MC.02.AI.11');
        wires.break('IE.02.AO.02', 'IE.02.AI.01');
      },
      [
        'wire IE.02.AO.02 → IE.02.AI.01',
        'wire MC.01.AO.01 → MC.02.AI.11',
        'wire MC.02.RO.22 → MC.01.DI.02',
        'wire MC.03.RO.27 → MC.03.DI.38',
      ],
    ],
    [
      'an input of the host that fails in the middle',
      ({ io }) => {
        io.fail('MC.01.DI.03', Infinity);
      },
      ['host MC.01.DI.03'],
    ],
    [
      'files of a DUT that fail in the middle',
      ({ ssh }) => {
        const broken = [`${SYSFS}/AI2.2/in_voltage_input`, `${SYSFS}/DI3.08/value`];
        ssh.answer((_, command) => broken.map(readFileCommand).includes(command), FAILED);
        // The host drives this one.
        const driven = readFileCommand(`${SYSFS}/AI1.1/in_voltage_input`);
        ssh.answer((dut, command) => dut === 'MC.02' && command === driven, FAILED);
      },
      [
        'wire MC.01.AO.01 → MC.02.AI.11',
        'wire MC.02.AO.21 → MC.02.AI.22',
        'wire MC.03.RO.27 → MC.03.DI.38',
      ],
    ],
  ])(
    '[test-rig/02 §3] every output of the host and of the DUTs is at 0 after %s',
    async (_, prepare, expected) => {
      const world = setup();
      prepare(world);

      const check = await world.selfCheck();

      expect(faults(check)).toEqual(expected);
      expect(world.onAtShutdown).toEqual([]);
      expect(world.ssh.outputsOn).toEqual([]);
      expect(world.io.volts('MC.01.AO.01')).toBe(0);
      // Only the cuts of the DUT that is still in use.
      const inUse = world.ssh.isUp('MC.02') ? 'MC.02' : 'MC.03';
      expect(world.io.relaysOn.toSorted()).toEqual(CUTS_OF_USE[inUse]);
    },
  );
});

describe('files of a controller', () => {
  it.each<[Name, DutName, string]>([
    ['MC.02.DI.21', 'MC.02', 'DI2.01'],
    ['MC.03.DI.216', 'MC.03', 'DI2.16'],
    ['MC.03.DI.39', 'MC.03', 'DI3.09'],
  ])('[test-rig/02 §3.1] %s of %s is read from %s/value', async (_, dut, folder) => {
    const { commands, selfCheck } = setup();

    expect(await selfCheck()).toEqual({ ok: true });

    expect(commands(dut)).toContain(readFileCommand(`${SYSFS}/${folder}/value`));
  });

  it.each<[Name, DutName, string]>([
    ['MC.02.DO.11', 'MC.02', 'DO1.01'],
    ['MC.02.RO.21', 'MC.02', 'RO2.01'],
    ['MC.03.RO.313', 'MC.03', 'RO3.13'],
  ])('[test-rig/02 §3.1] %s of %s is switched by 1 and 0 in %s/value', async (_, dut, folder) => {
    const { commands, selfCheck } = setup();

    expect(await selfCheck()).toEqual({ ok: true });

    const path = `${SYSFS}/${folder}/value`;
    expect(commands(dut)).toContain(writeFileCommand(path, 1));
    expect(commands(dut)).toContain(writeFileCommand(path, 0));
  });

  it.each(['DI', 'DO', 'RO'])(
    '[test-rig/02 §3.1] a channel of %s is `1.01` or `1.1`, whichever exists',
    async (signal) => {
      const { selfCheck, ssh, wires } = setup();
      const names = new Set(
        LINKS.flatMap(({ from, to }) => [from, to]).filter((name) =>
          new RegExp(String.raw`^MC\.0[23]\.${signal}\.`).test(name),
        ),
      );
      // Every second one, so both forms are there on one DUT.
      const plain = [...names].filter((_, i) => i % 2 === 0);
      for (const name of plain) ssh.setFolder(name, 'plain');

      expect(plain).not.toEqual([]);
      expect(await selfCheck()).toEqual({ ok: true });

      // The values come from these files: a fault is still seen.
      wires.break('MC.02.DO.11', 'MC.01.DI.08');
      expect(faults(await selfCheck())).toEqual(['wire MC.02.DO.11 → MC.01.DI.08']);
    },
  );

  it.each([
    ['output', 'MC.02.RO.22', 'MC.02.RO.22 → MC.01.DI.02'],
    ['input', 'MC.02.DI.12', 'MC.01.RO.01.NO → MC.02.DI.12'],
  ])(
    '[test-rig/02 §3.1] an %s with neither file: the wire fails and is named',
    async (_, name, wire) => {
      const { selfCheck, ssh } = setup();
      ssh.setFolder(name, 'none');

      const check = await selfCheck();

      expect(faults(check)).toEqual([`wire ${wire}`]);
      expect(textsOf(check)[0]).toContain(`${wire}: `);
    },
  );

  it.each<[Name, DutName, string, string, number]>([
    ['MC.02.AI.11', 'MC.02', 'AI1.1/in_voltage_input', 'AI1.1/mode_voltage_current', 0],
    ['MC.03.AI.11', 'MC.03', 'AI1.1/in_voltage_input', 'AI1.1/mode_voltage_current', 0],
    ['MC.02.AI.21', 'MC.02', 'AI2.1/in_voltage_input', 'AI2.1/mode', 1],
    ['MC.02.AI.23', 'MC.02', 'AI2.3/in_voltage_input', 'AI2.3/mode', 1],
    ['MC.02.AO.11', 'MC.02', 'AO1.1/out_voltage_input', 'AO1.1/mode_voltage_current_resistance', 0],
    ['MC.03.AO.11', 'MC.03', 'AO1.1/out_voltage_input', 'AO1.1/mode_voltage_current_resistance', 0],
  ])(
    '[test-rig/02 §3.1] %s of %s: %s is in mV, and used only after %s = %d',
    async (_, dut, valueFile, mode, volts) => {
      const { commands, selfCheck } = setup();

      // Without the mode, or with volts for mV, the voltages would not agree.
      expect(await selfCheck()).toEqual({ ok: true });

      const all = commands(dut);
      const modeSet = firstIndex(all, writeFileCommand(`${SYSFS}/${mode}`, volts));
      expect(modeSet).toBeLessThan(firstIndex(all, `${SYSFS}/${valueFile}`));
    },
  );

  it('[test-rig/02 §3.1] MC.02.AO.21 is written in mV, and has no mode file', async () => {
    const { commands, selfCheck } = setup();

    expect(await selfCheck()).toEqual({ ok: true });

    const files = commands('MC.02').flatMap((command) => /AO2\.1\/\w+/.exec(command) ?? []);
    expect(new Set(files)).toEqual(new Set(['AO2.1/out_voltage_input']));
  });

  it('[test-rig/02 §3.1] the directory is `sysfs` of this DUT in rig.yaml', async () => {
    const duts: RigFile['duts'] = {
      'MC.02': { ...EXAMPLE.duts['MC.02'], sysfs: '/first/by-sys' },
      'MC.03': { ...EXAMPLE.duts['MC.03'], sysfs: '/second/by-sys' },
    };
    const { commands, moved, selfCheck } = setup({ file: { ...EXAMPLE, duts } });

    expect(await selfCheck()).toEqual({ ok: true });

    expect(moved()).toEqual(dutOutputs());
    expect(commands('MC.02').join('\n')).not.toContain('/second/');
    expect(commands('MC.03').join('\n')).not.toContain('/first/');
  });
});

describe('registers of an extension', () => {
  const coil = (unit: number, address: number): MbpollTarget => ({
    line: LINE,
    unit,
    type: 'coil',
    address,
  });
  const holding = (address: number): MbpollTarget => ({
    line: LINE,
    unit: 2,
    type: 'holding',
    address,
  });
  const float = (address: number): MbpollTarget => ({
    line: LINE,
    unit: 2,
    type: 'holding-float',
    address,
  });

  it('[test-rig/02 §3.2] mbpoll runs on MC.02 as in the example: IE.03.RO.05 on, IE.03.DI.01 read', async () => {
    const { commands, selfCheck } = setup();

    expect(await selfCheck()).toEqual({ ok: true });

    // The quotes are for the shell.
    const onMc02 = commands('MC.02').map((command) => command.replaceAll("'", ''));
    expect(onMc02).toContain('mbpoll -m rtu -b 19200 -P even -a 3 -0 -1 -t 0 -r 4 /dev/ttyNS0 1');
    expect(onMc02).toContain('mbpoll -m rtu -b 19200 -P even -a 3 -0 -1 -t 0 -r 13 /dev/ttyNS0');
    expect(commands('MC.03').filter((command) => command.includes('mbpoll'))).toEqual([]);
  });

  it('[test-rig/02 §3.2] the serial device is `line` of rig.yaml', async () => {
    const duts = { ...EXAMPLE.duts, 'MC.02': { ...EXAMPLE.duts['MC.02'], line: '/dev/ttyS7' } };
    const { commands, selfCheck } = setup({ file: { ...EXAMPLE, duts } });

    expect(await selfCheck()).toEqual({ ok: true });

    const mbpoll = commands('MC.02').filter((command) => command.startsWith('mbpoll'));
    expect(mbpoll).not.toEqual([]);
    expect(mbpoll.filter((command) => !command.includes('/dev/ttyS7'))).toEqual([]);
  });

  it.each<[Name, number, number]>([
    ['IE.02.RO.01', 2, 0],
    ['IE.02.RO.05', 2, 4],
    ['IE.03.RO.01', 3, 0],
    ['IE.03.RO.13', 3, 12],
  ])('[test-rig/02 §3.2] %s of unit %d is switched by coil %d', async (_, unit, address) => {
    const { commands, selfCheck } = setup();

    expect(await selfCheck()).toEqual({ ok: true });

    expect(commands('MC.02')).toContain(mbpollCommand(coil(unit, address), 1));
    expect(commands('MC.02')).toContain(mbpollCommand(coil(unit, address), 0));
  });

  it.each<[Name, number, number]>([
    ['IE.02.DI.01', 2, 5],
    ['IE.02.DI.04', 2, 8],
    ['IE.03.DI.02', 3, 14],
    ['IE.03.DI.12', 3, 24],
  ])('[test-rig/02 §3.2] %s of unit %d is read from coil %d', async (_, unit, address) => {
    const { commands, selfCheck } = setup();

    expect(await selfCheck()).toEqual({ ok: true });

    expect(commands('MC.02')).toContain(mbpollCommand(coil(unit, address)));
  });

  it.each<[Name, number]>([
    ['IE.02.AO.01', 2],
    ['IE.02.AO.03', 4],
  ])('[test-rig/02 §3.2] %s is holding register %d, 0–4000 for 0–10 V', async (_, address) => {
    const { commands, selfCheck } = setup();

    // With another scale the other end would measure another voltage.
    expect(await selfCheck()).toEqual({ ok: true });

    const write = `${mbpollCommand(holding(address))} `;
    const values = commands('MC.02')
      .filter((command) => command.startsWith(write))
      .map((command) => Number(command.slice(write.length)));
    expect(Math.max(...values)).toBeGreaterThan(0);
    expect(values.at(-1)).toBe(0);
  });

  it.each<[Name, number, number]>([
    ['IE.02.AI.01', 6, 1019],
    ['IE.02.AI.04', 12, 1022],
  ])(
    '[test-rig/02 §3.2] %s is the float at %d, read only after holding register %d is 1',
    async (_, address, mode) => {
      const { commands, selfCheck } = setup();

      expect(await selfCheck()).toEqual({ ok: true });

      const all = commands('MC.02');
      const modeSet = firstIndex(all, mbpollCommand(holding(mode), 1));
      expect(modeSet).toBeLessThan(firstIndex(all, mbpollCommand(float(address))));
    },
  );

  const NO_VALUE: SshResult = {
    ok: true,
    stdout: 'mbpoll 1.5.2 - ModBus(R) Master Simulator\n\n-- Polling slave 3...\n\n',
  };

  it.each<[string, string, SshResult, string]>([
    ['a read fails', mbpollCommand(coil(3, 24)), FAILED, 'IE.03.RO.01 → IE.03.DI.12'],
    ['a read has no value', mbpollCommand(coil(3, 24)), NO_VALUE, 'IE.03.RO.01 → IE.03.DI.12'],
    ['a float fails', mbpollCommand(float(6)), FAILED, 'IE.02.AO.02 → IE.02.AI.01'],
    ['a float has no value', mbpollCommand(float(6)), NO_VALUE, 'IE.02.AO.02 → IE.02.AI.01'],
    ['a write fails', mbpollCommand(coil(3, 0), 1), FAILED, 'IE.03.RO.01 → IE.03.DI.12'],
  ])(
    '[test-rig/02 §3.2] %s: the wire is named, and no 0 is reported',
    async (_, broken, result, wire) => {
      const { selfCheck, ssh } = setup();
      ssh.answer((_dut, command) => command === broken, result);

      const check = await selfCheck();

      expect(faults(check)).toEqual([`wire ${wire}`]);
      expect(textsOf(check)[0]).toContain(`${wire}: `);
      expect(textsOf(check)[0]).not.toMatch(/stays|\b0 V/);
    },
  );
});
