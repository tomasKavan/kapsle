import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRig } from './create-rig.js';
import type { DutName } from './dut-name.js';
import type { SshResult } from './dut-ssh.js';
import type { Name } from './name.js';
import type { RigFile } from './rig-file.js';
import { SHUTDOWN_COMMAND } from './shutdown-command.js';
import type { Signal } from './signal.js';
import { FakeDutSsh, FakeHostIo, type FakeRigCall } from './testing/index.js';

const DUT = { ssh: 'root', ws: 8401, sysfs: '/run/unipi-plc/by-sys' };

/** A part of the rig of test-rig/01 §2, with every kind of wire. */
const FILE: RigFile = {
  duts: {
    'MC.02': { ...DUT, host: '192.0.2.2', parts: ['IE.02', 'IE.03'], line: '/dev/ttyNS0' },
    'MC.03': { ...DUT, host: '192.0.2.3', parts: [] },
  },
  cuts: {
    'MC.02': 'MC.01.RO.08.NC',
    'MC.03': 'MC.01.RO.07.NC',
    'IE.02': 'MC.01.RO.06.NC',
    'IE.03': 'IE.01.RO.01.NC',
    'PS.04': 'MC.01.RO.05.NC',
    'TH.02': 'MC.01.RO.03.NC',
  },
  dali: { 'DL.01': 'MC.01.RO.04.NC', 'DL.04': 'MC.01.RO.04.NO' },
  wires: [
    { from: 'MC.01.RO.01.NO', to: 'MC.02.DI.12', invert: false },
    { from: 'MC.01.RO.01.NC', to: 'MC.03.DI.12', invert: false },
    { from: 'IE.01.RO.05.NO', to: 'MC.02.DI.21', invert: false },
    { from: 'IE.01.RO.07.NO', to: 'IE.03.DI.01', invert: false },
    { from: 'IE.01.RO.07.NC', to: 'MC.03.DI.216', invert: false },
    { from: 'IE.01.RO.03.NO', to: 'IE.02.DI.03', invert: false },
    { from: 'MC.02.RO.21', to: 'MC.01.DI.01', invert: false },
    { from: 'MC.03.RO.21', to: 'MC.01.DI.01', invert: false },
    { from: 'MC.02.RO.22', to: 'MC.01.DI.02', invert: false },
    { from: 'IE.03.RO.05', to: 'MC.01.DI.06', invert: false },
    { from: 'MC.03.RO.38', to: 'MC.01.DI.06', invert: false },
    { from: 'MC.02.DO.11', to: 'MC.01.DI.08', invert: true },
    { from: 'MC.03.DO.11', to: 'MC.01.DI.10', invert: true },
    { from: 'MC.01.AO.01', to: 'MC.02.AI.11', invert: false, tolerance: 0.1 },
    { from: 'MC.01.AO.01', to: 'MC.02.AI.21', invert: false, tolerance: 0.1 },
    { from: 'MC.02.AO.11', to: 'MC.01.AI.01', invert: false, tolerance: 0.1 },
    { from: 'IE.02.AO.01', to: 'MC.01.AI.02', invert: false, tolerance: 0.1 },
  ],
  loops: [
    { from: 'MC.02.RO.24', to: 'MC.02.DI.22' },
    { from: 'IE.03.RO.01', to: 'IE.03.DI.12' },
    { from: 'MC.02.AO.21', to: 'MC.02.AI.22', tolerance: 0.1 },
    { from: 'MC.03.RO.27', to: 'MC.03.DI.38' },
    { from: 'MC.03.AO.11', to: 'MC.03.AI.11', tolerance: 0.1 },
  ],
  calibration: { 'MC.01.AI.01': { gain: 1.02, offset: -0.05 } },
};

/** The cut relays that are on while only this DUT has power (test-rig/01 §2.2). */
const CUTS_OF_USE: Readonly<Record<DutName, readonly Name[]>> = {
  'MC.02': ['MC.01.RO.07'],
  'MC.03': ['IE.01.RO.01', 'MC.01.RO.06', 'MC.01.RO.08'],
};

const ALL_RELAYS = ['MC.01', 'IE.01', 'IE.05'].flatMap((board) =>
  Array.from({ length: 8 }, (_, i) => `${board}.RO.0${String(i + 1)}`),
);

/** Longer than every wait of `use()`. */
const LONG = 10 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(opts: { bootDeadlineMs?: number } = {}) {
  const calls: FakeRigCall[] = [];
  const io = new FakeHostIo({ calls });
  const ssh = new FakeDutSsh({ io, calls });
  const rig = createRig(FILE, { io, ssh, ...opts });
  /** `use()` to its end. */
  const use = async (dut: DutName) => {
    await Promise.all([rig.use(dut), vi.advanceTimersByTimeAsync(LONG)]);
  };
  const relaysOn = () => io.relaysOn.toSorted();
  return { calls, io, ssh, rig, use, relaysOn };
}

async function inUse(dut: DutName) {
  const world = setup();
  await world.use(dut);
  return world;
}

const refused: unknown = expect.objectContaining({ name: 'RigError', kind: 'refused' });

describe('drive', () => {
  it('[test-rig/02 §2] over `NO`, true turns the relay on and false off', async () => {
    const { rig, relaysOn } = await inUse('MC.02');

    await rig.drive('MC.02.DI.12', true);
    expect(relaysOn()).toEqual(['MC.01.RO.01', 'MC.01.RO.07']);

    await rig.drive('MC.02.DI.12', false);
    expect(relaysOn()).toEqual(['MC.01.RO.07']);
  });

  it('[test-rig/02 §2] over `NC`, false turns the relay on and true off', async () => {
    const { rig, relaysOn } = await inUse('MC.03');

    await rig.drive('MC.03.DI.12', false);
    expect(relaysOn()).toEqual(['IE.01.RO.01', 'MC.01.RO.01', 'MC.01.RO.06', 'MC.01.RO.08']);

    await rig.drive('MC.03.DI.12', true);
    expect(relaysOn()).toEqual(CUTS_OF_USE['MC.03']);
  });

  it('[test-rig/02 §2] moves an input of an extension of the DUT in use', async () => {
    const { rig, relaysOn } = await inUse('MC.02');

    await rig.drive('IE.03.DI.01', true);

    expect(relaysOn()).toEqual(['IE.01.RO.07', 'MC.01.RO.07']);
  });

  it.each(['MC.02.AI.11', 'MC.02.AI.21'])(
    '[test-rig/02 §2] sets the volts at the analog input %s',
    async (input) => {
      const { io, rig } = await inUse('MC.02');

      await rig.drive(input, 2.5);

      expect(io.volts('MC.01.AO.01')).toBe(2.5);
    },
  );

  it.each<[string, DutName, Name]>([
    ['the other DUT', 'MC.02', 'MC.03.DI.12'],
    ['an extension of the other DUT', 'MC.03', 'IE.03.DI.01'],
  ])('[test-rig/02 §2] refuses an input of %s; nothing moves', async (_, dut, input) => {
    const { calls, rig } = await inUse(dut);
    calls.length = 0;

    await expect(rig.drive(input, true)).rejects.toEqual(refused);

    expect(calls).toEqual([]);
  });

  it.each([
    ['in no wire', 'MC.02.DI.13'],
    ['in a loop', 'MC.02.DI.22'],
    ['an output', 'MC.02.RO.21'],
  ])('[test-rig/02 §2] refuses a name the host does not drive: %s', async (_, name) => {
    const { calls, rig } = await inUse('MC.02');
    calls.length = 0;

    await expect(rig.drive(name, true)).rejects.toEqual(refused);

    expect(calls).toEqual([]);
  });
});

describe('read', () => {
  it('[test-rig/02 §2] gives the host input of a relay output', async () => {
    const { io, rig } = await inUse('MC.02');

    expect(await rig.read('MC.02.RO.21')).toBe(false);
    io.setInput('MC.01.DI.01', true);
    expect(await rig.read('MC.02.RO.21')).toBe(true);
    expect(await rig.read('MC.02.RO.22')).toBe(false);
  });

  it('[test-rig/02 §2] a shared host input is read for the DUT in use', async () => {
    const { io, rig } = await inUse('MC.03');
    io.setInput('MC.01.DI.06', true);

    expect(await rig.read('MC.03.RO.38')).toBe(true);
  });

  it('[test-rig/02 §2] gives the opposite of the host input for an inverted output', async () => {
    const { io, rig } = await inUse('MC.02');

    expect(await rig.read('MC.02.DO.11')).toBe(true);
    io.setInput('MC.01.DI.08', true);
    expect(await rig.read('MC.02.DO.11')).toBe(false);
  });

  it('[test-rig/02 §1] corrects an analog value with `gain` and `offset`', async () => {
    const { io, rig } = await inUse('MC.02');
    io.setAnalogIn('MC.01.AI.01', 5);

    expect(await rig.read('MC.02.AO.11')).toBeCloseTo(5 * 1.02 - 0.05, 6);
  });

  it('[test-rig/02 §1] an analog input without a calibration is read as measured', async () => {
    const { io, rig } = await inUse('MC.02');
    io.setAnalogIn('MC.01.AI.02', 5);

    expect(await rig.read('IE.02.AO.01')).toBe(5);
  });

  it.each<[string, DutName, Name]>([
    ['the other DUT', 'MC.02', 'MC.03.RO.21'],
    ['an extension of the other DUT', 'MC.03', 'IE.03.RO.05'],
  ])('[test-rig/02 §2] refuses an output of %s', async (_, dut, output) => {
    const { rig } = await inUse(dut);

    await expect(rig.read(output)).rejects.toEqual(refused);
  });

  it.each([
    ['in no wire', 'MC.02.RO.11'],
    ['in a loop', 'MC.02.RO.24'],
    ['an input', 'MC.02.DI.12'],
  ])('[test-rig/02 §2] refuses a name the host does not watch: %s', async (_, name) => {
    const { rig } = await inUse('MC.02');

    await expect(rig.read(name)).rejects.toEqual(refused);
  });
});

describe('ends and loops', () => {
  it.each<[DutName, Signal, Name[]]>([
    ['MC.02', 'DI', ['MC.02.DI.12', 'MC.02.DI.21']],
    ['MC.02', 'RO', ['MC.02.RO.21', 'MC.02.RO.22']],
    ['MC.02', 'DO', ['MC.02.DO.11']],
    ['MC.02', 'AI', ['MC.02.AI.11', 'MC.02.AI.21']],
    ['MC.02', 'AO', ['MC.02.AO.11']],
    ['MC.03', 'DI', ['MC.03.DI.12', 'MC.03.DI.216']],
    ['MC.03', 'RO', ['MC.03.RO.21', 'MC.03.RO.38']],
    ['MC.03', 'DO', ['MC.03.DO.11']],
    ['MC.03', 'AI', []],
    ['MC.03', 'AO', []],
  ])(
    '[test-rig/02 §2] %s: ends(%s) are its own wires to the host, without loops',
    async (dut, signal, names) => {
      const { rig } = await inUse(dut);

      expect(rig.ends(signal).toSorted()).toEqual(names);
    },
  );

  it.each<[Name, Signal, Name[]]>([
    ['IE.03', 'DI', ['IE.03.DI.01']],
    ['IE.03', 'RO', ['IE.03.RO.05']],
    ['IE.02', 'DI', ['IE.02.DI.03']],
    ['IE.02', 'AO', ['IE.02.AO.01']],
  ])(
    '[test-rig/02 §2] of %s, ends(%s) are only those of the extension',
    async (of, signal, names) => {
      const { rig } = await inUse('MC.02');

      expect(rig.ends(signal, of)).toEqual(names);
    },
  );

  it.each<[DutName, string[]]>([
    [
      'MC.02',
      ['IE.03.RO.01 → IE.03.DI.12', 'MC.02.AO.21 → MC.02.AI.22', 'MC.02.RO.24 → MC.02.DI.22'],
    ],
    ['MC.03', ['MC.03.AO.11 → MC.03.AI.11', 'MC.03.RO.27 → MC.03.DI.38']],
  ])('[test-rig/02 §2] %s: loops() are its own and those of its extensions', async (dut, loops) => {
    const { rig } = await inUse(dut);

    expect(
      rig
        .loops()
        .map(({ from, to }) => `${from} → ${to}`)
        .toSorted(),
    ).toEqual(loops);
  });

  it('[test-rig/02 §2] with no DUT in use, ends, loops, drive and read are refused', async () => {
    const { calls, rig } = setup();

    expect(() => rig.ends('DI')).toThrow(refused);
    expect(() => rig.loops()).toThrow(refused);
    await expect(rig.drive('MC.02.DI.12', true)).rejects.toEqual(refused);
    await expect(rig.read('MC.02.RO.21')).rejects.toEqual(refused);
    expect(calls).toEqual([]);
  });
});

describe('power and dali', () => {
  it.each([
    ['IE.02', 'MC.01.RO.06'],
    ['IE.03', 'IE.01.RO.01'],
    ['TH.02', 'MC.01.RO.03'],
    ['PS.04', 'MC.01.RO.05'],
  ])('[test-rig/02 §2] power(%s) moves the relay of its cut, %s', async (part, relay) => {
    const { rig, relaysOn } = setup();

    await rig.power(part, false);
    expect(relaysOn()).toEqual([relay]);

    await rig.power(part, true);
    expect(relaysOn()).toEqual([]);
  });

  it('[test-rig/02 §2] power() refuses a part that has no cut', async () => {
    const { calls, rig } = setup();

    await expect(rig.power('IE.04', false)).rejects.toEqual(refused);

    expect(calls).toEqual([]);
  });

  it('[test-rig/02 §2] dali() gives the bus to DL.04 over `NO` and to DL.01 over `NC`', async () => {
    const { rig, relaysOn } = setup();

    await rig.dali('DL.04');
    expect(relaysOn()).toEqual(['MC.01.RO.04']);

    await rig.dali('DL.01');
    expect(relaysOn()).toEqual([]);
  });
});

describe('reset', () => {
  it('[test-rig/02 §2] with no DUT in use, every relay goes off: everything has power', async () => {
    const { io, rig, relaysOn } = setup();
    for (const relay of ALL_RELAYS) await io.relay(relay, true);

    await rig.reset();

    expect(relaysOn()).toEqual([]);
  });

  it('[test-rig/02 §2] the analog output goes to 0', async () => {
    const { io, rig } = setup();
    await io.analogOut('MC.01.AO.01', 7);

    await rig.reset();

    expect(io.volts('MC.01.AO.01')).toBe(0);
  });

  it.each<DutName>(['MC.02', 'MC.03'])(
    '[test-rig/02 §2] after use(%s) its cuts stay and every other relay goes off',
    async (dut) => {
      const { calls, io, rig, relaysOn } = await inUse(dut);
      const cuts = CUTS_OF_USE[dut];
      for (const relay of ALL_RELAYS.filter((name) => !cuts.includes(name))) {
        // These would take the power of the DUT in use.
        if (relay !== 'MC.01.RO.07' && relay !== 'MC.01.RO.08') await io.relay(relay, true);
      }
      calls.length = 0;

      await rig.reset();

      expect(relaysOn()).toEqual(cuts);
      // Not even for a moment: the other DUT would start.
      const released = calls.filter((call) => call.op === 'relay' && !call.on);
      expect(released.filter((call) => 'name' in call && cuts.includes(call.name))).toEqual([]);
    },
  );

  it('[test-rig/02 §2] a cut made by power() goes', async () => {
    const { rig, relaysOn } = await inUse('MC.02');
    await rig.power('IE.02', false);

    await rig.reset();

    expect(relaysOn()).toEqual(CUTS_OF_USE['MC.02']);
  });
});

describe('use', () => {
  it.each<DutName>(['MC.02', 'MC.03'])(
    '[test-rig/02 §2] use(%s): only this DUT and its parts have power',
    async (dut) => {
      const { relaysOn, ssh } = await inUse(dut);

      expect(relaysOn()).toEqual(CUTS_OF_USE[dut]);
      expect([ssh.isUp('MC.02'), ssh.isUp('MC.03')]).toEqual([dut === 'MC.02', dut === 'MC.03']);
    },
  );

  it.each<[DutName, DutName]>([
    ['MC.02', 'MC.03'],
    ['MC.03', 'MC.02'],
  ])(
    '[test-rig/02 §2] from %s to %s: shut down, cut with the parts, power with the parts, SSH',
    async (from, to) => {
      const { calls, use } = await inUse(from);
      calls.length = 0;

      await use(to);

      const relays = (names: readonly Name[], on: boolean) =>
        names.map((name) =>
          calls.findIndex((call) => call.op === 'relay' && call.name === name && call.on === on),
        );
      const shutdown = calls.findIndex(
        (call) => call.op === 'ssh' && call.dut === from && call.command === SHUTDOWN_COMMAND,
      );
      const cut = relays(CUTS_OF_USE[to], true);
      const power = relays(CUTS_OF_USE[from], false);
      const answer = calls.findLastIndex((call) => call.op === 'ssh' && call.dut === to);

      expect([shutdown, ...cut, ...power, answer]).not.toContain(-1);
      expect(shutdown).toBeLessThan(Math.min(...cut));
      expect(Math.max(...cut)).toBeLessThan(Math.min(...power));
      expect(Math.max(...power)).toBeLessThan(answer);
    },
  );

  it('[test-rig/02 §2] the cut waits until the other DUT is down, and comes before 60 s', async () => {
    const { io, rig, ssh } = setup();
    ssh.setShutdown('MC.03', 10_000);
    const used = rig.use('MC.02');

    await vi.advanceTimersByTimeAsync(9_999);
    expect(io.relaysOn).not.toContain('MC.01.RO.07');

    await vi.advanceTimersByTimeAsync(50_000);
    expect(io.relaysOn).toContain('MC.01.RO.07');
    await Promise.all([used, vi.advanceTimersByTimeAsync(LONG)]);
  });

  it('[test-rig/02 §2] a DUT that does not shut down is cut after 60 s, not before', async () => {
    const { io, rig, ssh } = setup();
    ssh.setShutdown('MC.03', 'never');
    const used = rig.use('MC.02');

    await vi.advanceTimersByTimeAsync(59_999);
    expect(io.relaysOn).not.toContain('MC.01.RO.07');

    await vi.advanceTimersByTimeAsync(1);
    expect(io.relaysOn).toContain('MC.01.RO.07');
    await Promise.all([used, vi.advanceTimersByTimeAsync(LONG)]);
  });

  it.each<[string, SshResult]>([
    ['failed', { ok: false, kind: 'failed', code: 1, stdout: '', stderr: 'no' }],
    ['timeout', { ok: false, kind: 'timeout', message: 'too slow' }],
  ])('[test-rig/02 §2] a shutdown that ends as `%s` does not stop use()', async (_, result) => {
    const { relaysOn, ssh, use } = setup();
    ssh.answer((dut, command) => dut === 'MC.03' && command === SHUTDOWN_COMMAND, result);

    await use('MC.02');

    expect(relaysOn()).toEqual(CUTS_OF_USE['MC.02']);
  });

  it('[test-rig/02 §2] resolves only after the wanted DUT answers over SSH', async () => {
    const { rig, ssh } = await inUse('MC.03');
    ssh.setBoot('MC.02', 40_000);
    let resolved = false;
    const used = rig.use('MC.02').then(() => {
      resolved = true;
    });

    for (let s = 0; s < 120 && !ssh.isUp('MC.02'); s++) {
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(ssh.isUp('MC.02')).toBe(true);

    await Promise.all([used, vi.advanceTimersByTimeAsync(LONG)]);
    expect(resolved).toBe(true);
  });

  it('[basics/02 §4.1] a wanted DUT that never answers ends use() as `dut-silent`', async () => {
    const { rig, ssh, use } = setup({ bootDeadlineMs: 30_000 });
    await use('MC.03');
    ssh.setBoot('MC.02', 'never');

    await Promise.all([
      expect(rig.use('MC.02')).rejects.toMatchObject({ name: 'RigError', kind: 'dut-silent' }),
      vi.advanceTimersByTimeAsync(LONG),
    ]);
  });

  it('[test-rig/02 §2] after a change of the DUT, ends() and drive() follow', async () => {
    const { rig, relaysOn, use } = await inUse('MC.02');

    await use('MC.03');

    expect(rig.ends('DO')).toEqual(['MC.03.DO.11']);
    await expect(rig.drive('MC.02.DI.12', true)).rejects.toEqual(refused);
    await rig.drive('MC.03.DI.216', false);
    expect(relaysOn()).toEqual([...CUTS_OF_USE['MC.03'], 'IE.01.RO.07'].toSorted());
  });
});
