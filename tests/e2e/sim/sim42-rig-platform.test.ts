/** `getRig()` over the fakes of `@kapsle/rig`: there is no simulator of the rig (basics/03 §1). */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { DutName, Name } from '@kapsle/rig';
import { FakeDutSsh, FakeHostIo, type FakeRigCall } from '@kapsle/rig/testing';
import { afterAll, beforeAll, describe, expect, onTestFinished, vi } from 'vitest';

import { configText } from '../harness/base-config.js';
import { e2e, makeConfig } from '../harness/define.js';
import { createDut } from '../harness/dut.js';
import {
  createRigPlatform,
  startOnBaseConfig,
  startOnRig,
  type RigPlatform,
} from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig-platform',
  title: 'the platform of the rig tests',
  description: '`getRig()` for the DUT of the run, and the reset at the start of a file',
});

const EXAMPLE = fileURLToPath(new URL('../rig/rig.example.yaml', import.meta.url));

/** The cut relays that are on while only this DUT has power (test-rig/01 §2.2). */
const CUTS_OF_USE: Readonly<Record<DutName, readonly Name[]>> = {
  'MC.02': ['MC.01.RO.07'],
  'MC.03': ['IE.01.RO.01', 'MC.01.RO.06', 'MC.01.RO.08'],
};

/** Fake timers that run on by themselves: `use()` waits for half a minute. Returns their end. */
function runFast(): () => void {
  const everyMs = setInterval;
  const stop = clearInterval;
  vi.useFakeTimers();
  const pump = everyMs(() => void vi.advanceTimersByTimeAsync(1_000), 1);
  return () => {
    stop(pump);
    vi.useRealTimers();
  };
}

/** The rig as the file before left it: `dut` in use, two relays on and 5 V. */
async function usedRig(dut: DutName) {
  const calls: FakeRigCall[] = [];
  const io = new FakeHostIo({ calls });
  const ssh = new FakeDutSsh({ io, calls });
  for (const relay of [...CUTS_OF_USE[dut], 'MC.01.RO.01', 'IE.05.RO.03']) {
    await io.relay(relay, true);
  }
  await io.analogOut('MC.01.AO.01', 5);
  calls.length = 0;
  return { calls, io, ssh };
}

/** What happens to `kapsle` on the DUT, with the state of the rig at that moment. */
interface Step {
  readonly op: 'write' | 'restart';
  readonly dut: DutName;
  /** Of a write. */
  readonly text?: string;
  readonly relaysOn: readonly Name[];
  readonly volts: number;
}

/**
 * A platform over the fakes that logs each write and restart that succeeds. The write is the real
 * one; `sim43` has the real restart, which needs a WS API that comes back.
 */
async function loggedPlatform(name: DutName) {
  const { calls, io, ssh } = await usedRig(name);
  const steps: Step[] = [];
  const log = (step: Pick<Step, 'op' | 'dut' | 'text'>): void => {
    steps.push({ ...step, relaysOn: io.relaysOn.toSorted(), volts: io.volts('MC.01.AO.01') });
  };
  const platform = createRigPlatform({
    dut: name,
    rigFile: EXAMPLE,
    io,
    ssh,
    makeDut: (dutName, entry, deps) => {
      const dut = createDut(dutName, entry, deps);
      return {
        ...dut,
        writeConfig: async (text) => {
          await dut.writeConfig(text);
          log({ op: 'write', dut: dutName, text });
        },
        restart: () => {
          log({ op: 'restart', dut: dutName });
          return Promise.resolve();
        },
      };
    },
  });
  const isWrite = (_: DutName, command: string): boolean =>
    command.includes('/etc/kapsle/config.yaml');
  return {
    platform,
    steps,
    /** The commands that have to do with `kapsle`, failed ones too. */
    kapsleCommands: () =>
      calls.flatMap((call) =>
        call.op === 'ssh' && call.command.includes('kapsle') ? [call.command] : [],
      ),
    /** `kapsle` is installed: its configuration can be written. */
    install: () => {
      ssh.answer(isWrite, { ok: true, stdout: '' });
    },
    /** Every write ends with this error. */
    refuseWrites: (stderr: string) => {
      ssh.answer(isWrite, { ok: false, kind: 'failed', code: 1, stdout: '', stderr });
    },
  };
}
type LoggedPlatform = Awaited<ReturnType<typeof loggedPlatform>>;

/**
 * Starts the suite it is called in as `rig-setup.ts` starts a file. `prepare` runs before the start.
 *
 * @returns the platform, once the suite runs
 */
function startedLikeAFile(
  name: DutName,
  prepare: (logged: LoggedPlatform) => void,
): () => LoggedPlatform {
  let logged: LoggedPlatform | undefined;
  let stopFast = (): void => undefined;
  const get = (): LoggedPlatform => {
    if (logged === undefined) throw new Error('not set up');
    return logged;
  };
  afterAll(() => {
    stopFast();
  });
  beforeAll(async () => {
    logged = await loggedPlatform(name);
    prepare(logged);
    stopFast = runFast();
  });
  startOnRig({
    getRig: () => get().platform.getRig(),
    close: () => get().platform.close(),
  });
  startOnBaseConfig({
    useBaseConfig: () => get().platform.useBaseConfig(),
    get bringsOwnConfig() {
      return get().platform.bringsOwnConfig;
    },
  });
  return get;
}

e2e(config, (test) => {
  test.for([
    ['MC.02', 'MC.02.DI.12', 'MC.03.DI.12'],
    ['MC.03', 'MC.03.DI.12', 'MC.02.DI.12'],
  ] as const)(
    '[basics/03 §2.2] getRig() gives rig, dut and at for the DUT of the run: %s',
    async ([name, own, foreign]) => {
      onTestFinished(runFast());
      const { calls, io, ssh } = await usedRig(name);
      const platform = createRigPlatform({ dut: name, rigFile: EXAMPLE, io, ssh });

      const { rig, dut, at } = await platform.getRig();

      expect(rig.ends('DI')).toContain(own);
      expect(rig.ends('DI')).not.toContain(foreign);
      expect(at(own)).toBe('PLC:1.unipi.di.02');
      await dut.run('true');
      expect(calls.at(-1)).toEqual({ op: 'ssh', dut: name, command: 'true' });
    },
  );

  test('[basics/03 §2.2] every test of a file gets the same rig, started once', async () => {
    onTestFinished(runFast());
    const { calls, io, ssh } = await usedRig('MC.02');
    const platform = createRigPlatform({ dut: 'MC.02', rigFile: EXAMPLE, io, ssh });
    const first = await platform.getRig();
    calls.length = 0;

    expect(await platform.getRig()).toBe(first);

    expect(calls).toEqual([]);
  });

  test.for([
    ['none', undefined],
    ['an empty one', ''],
    ['one of the host', 'MC.01'],
  ] as const)(
    '[basics/03 §2.2] refuses a run that names no DUT of the rig, and nothing moves: %s',
    async ([, name]) => {
      const { calls, io, ssh } = await usedRig('MC.02');
      const platform = createRigPlatform({
        rigFile: EXAMPLE,
        io,
        ssh,
        ...(name === undefined ? {} : { dut: name }),
      });

      await expect(platform.getRig()).rejects.toThrow(/MC\.02 or MC\.03/);

      expect(calls).toEqual([]);
    },
  );

  test('[test-rig/02 §1] refuses a wrong rig.yaml with every problem, and nothing moves', async ({
    ctx,
  }) => {
    const { calls, io, ssh } = await usedRig('MC.02');
    const rigFile = path.join(ctx.dir, 'rig.yaml');
    const text = await readFile(EXAMPLE, 'utf8');
    // two inputs that are used twice
    const wrong = text
      .replace('to: MC.02.DI.14 }', 'to: MC.02.DI.12 }')
      .replace('to: MC.03.DI.23 }', 'to: MC.03.DI.21 }');
    await writeFile(rigFile, wrong);

    const refusal = expect(createRigPlatform({ dut: 'MC.02', rigFile, io, ssh }).getRig()).rejects;

    await refusal.toThrow(rigFile);
    await refusal.toThrow('MC.02.DI.12');
    await refusal.toThrow('MC.03.DI.21');
    expect(calls).toEqual([]);
  });

  test('[test-rig/02 §1] a missing rig.yaml is refused with its path, and nothing moves', async ({
    ctx,
  }) => {
    const { calls, io, ssh } = await usedRig('MC.02');
    const rigFile = path.join(ctx.dir, 'none.yaml');

    await expect(createRigPlatform({ dut: 'MC.02', rigFile, io, ssh }).getRig()).rejects.toThrow(
      rigFile,
    );

    expect(calls).toEqual([]);
  });

  test('[test-rig/02 §1] toleranceOf() gives the tolerance of each analog wire and loop, by its DUT end', async ({
    ctx,
  }) => {
    onTestFinished(runFast());
    const { io, ssh } = await usedRig('MC.02');
    const rigFile = path.join(ctx.dir, 'rig.yaml');
    const withTolerance = (text: string, link: string, tolerance: number): string => {
      const line = `{ ${link}, tolerance: 0.1 }`;
      expect(text).toContain(line);
      return text.replace(line, `{ ${link}, tolerance: ${String(tolerance)} }`);
    };
    let text = await readFile(EXAMPLE, 'utf8');
    text = withTolerance(text, 'from: MC.01.AO.01, to: MC.02.AI.11', 0.2);
    text = withTolerance(text, 'from: MC.01.AO.01, to: MC.02.AI.21', 0.3);
    text = withTolerance(text, 'from: MC.02.AO.11, to: MC.01.AI.01', 0.4);
    text = withTolerance(text, 'from: MC.02.AO.21, to: MC.02.AI.22', 0.5);
    text = withTolerance(text, 'from: IE.02.AO.02, to: IE.02.AI.01', 0.6);
    await writeFile(rigFile, text);

    const { toleranceOf } = await createRigPlatform({ dut: 'MC.02', rigFile, io, ssh }).getRig();

    const ends = ['MC.02.AI.11', 'MC.02.AI.21', 'MC.02.AO.11'];
    const loopEnds = ['MC.02.AO.21', 'MC.02.AI.22', 'IE.02.AO.02', 'IE.02.AI.01'];
    expect(ends.map(toleranceOf)).toEqual([0.2, 0.3, 0.4]);
    expect(loopEnds.map(toleranceOf)).toEqual([0.5, 0.5, 0.6, 0.6]);
    expect(toleranceOf('MC.02.AO.24')).toBe(0.1);
  });

  test('[test-rig/02 §1] toleranceOf() throws with the name of an end that has no tolerance of its own', async ({
    ctx,
  }) => {
    onTestFinished(runFast());
    const { io, ssh } = await usedRig('MC.02');
    const rigFile = path.join(ctx.dir, 'rig.yaml');
    const line = '{ from: MC.02.AO.21, to: MC.02.AI.22, tolerance: 0.1 }';
    const text = await readFile(EXAMPLE, 'utf8');
    expect(text).toContain(line);
    await writeFile(rigFile, text.replace(line, '{ from: MC.02.AO.21, to: MC.02.AI.22 }'));

    const { toleranceOf } = await createRigPlatform({ dut: 'MC.02', rigFile, io, ssh }).getRig();

    const without = [
      'MC.02.AI.22', // a loop without one
      'MC.02.RO.21', // a digital wire
      'MC.02.AI.24', // in no wire and no loop
      'MC.01.AO.01', // two wires, each with its own
    ];
    for (const end of without) expect(() => toleranceOf(end), end).toThrow(end);
  });

  // It fails where the file exists: on the host of the rig, which runs no simulator tests.
  test('[test-rig/02 §1] the file is /etc/kapsle-rig/rig.yaml when nothing else is said', async () => {
    const { io, ssh } = await usedRig('MC.02');

    await expect(createRigPlatform({ dut: 'MC.02', io, ssh }).getRig()).rejects.toThrow(
      '/etc/kapsle-rig/rig.yaml',
    );
  });

  test('[test-rig/02 §2] ends() and drive() work at once: the DUT is in use', async () => {
    onTestFinished(runFast());
    const { io, ssh } = await usedRig('MC.02');
    const { rig } = await createRigPlatform({
      dut: 'MC.02',
      rigFile: EXAMPLE,
      io,
      ssh,
    }).getRig();

    expect(rig.ends('RO')).toContain('MC.02.RO.21');
    await rig.drive('MC.02.DI.14', true);

    expect(io.relaysOn).toContain('MC.01.RO.02');
  });

  test.for(['MC.02', 'MC.03'] as const)(
    '[test-rig/02 §2] the start gives the other DUT no power, also not for a moment: %s',
    async (name) => {
      onTestFinished(runFast());
      const { io, ssh } = await usedRig(name);
      const switchedOff: Name[] = [];
      io.onRelay((relay, on) => {
        if (!on) switchedOff.push(relay);
      });

      await createRigPlatform({ dut: name, rigFile: EXAMPLE, io, ssh }).getRig();

      // over `NC`, a relay that goes off gives power
      expect(switchedOff.filter((relay) => CUTS_OF_USE[name].includes(relay))).toEqual([]);
      expect(ssh.isUp(name === 'MC.02' ? 'MC.03' : 'MC.02')).toBe(false);
      expect(ssh.isUp(name)).toBe(true);
    },
  );

  describe.each(['MC.02', 'MC.03'] as const)('a file on %s', (name) => {
    let io: FakeHostIo | undefined;
    let real: RigPlatform | undefined;
    const close = vi.fn<RigPlatform['close']>();
    let stopFast = (): void => undefined;

    // hooks that end a file run last registered first: this one sees what `startOnRig` did
    afterAll(() => {
      stopFast();
      expect(close).toHaveBeenCalledTimes(1);
    });
    beforeAll(async () => {
      const before = await usedRig(name);
      ({ io } = before);
      stopFast = runFast();
      real = createRigPlatform({ dut: name, rigFile: EXAMPLE, io, ssh: before.ssh });
      close.mockImplementation(() => real?.close() ?? Promise.resolve());
    });
    startOnRig({
      getRig: () => real?.getRig() ?? Promise.reject(new Error('not set up')),
      close,
    });

    test('[test-rig/02 §4] it starts with the reset: relays off, analog output 0', () => {
      // all but those that keep the other DUT off
      expect(io?.relaysOn.toSorted()).toEqual(CUTS_OF_USE[name]);
      expect(io?.volts('MC.01.AO.01')).toBe(0);
    });
  });

  describe.each(['MC.02', 'MC.03'] as const)('a file on %s with the base configuration', (name) => {
    const logged = startedLikeAFile(name, ({ install }) => {
      install();
    });

    test('[test-rig/02 §4] it starts with the reset, then this configuration, then a restart', async () => {
      const { platform, steps } = logged();
      const { baseConfig } = await platform.getRig();
      const afterReset = { dut: name, relaysOn: CUTS_OF_USE[name], volts: 0 };

      expect(steps).toEqual([
        { op: 'write', text: configText(baseConfig), ...afterReset },
        { op: 'restart', ...afterReset },
      ]);
      // of this DUT: only MC.02 has something on its buses
      expect(Object.keys(baseConfig.drivers).includes('EXT')).toBe(name === 'MC.02');
    });
  });

  describe('a file that brings its own configuration', () => {
    // no `install()`: on this DUT every command about `kapsle` fails
    const logged = startedLikeAFile('MC.02', ({ platform }) => {
      platform.bringOwnConfig();
    });

    test('[test-rig/02 §4] it starts with the reset, also without `kapsle`, which is not touched', async () => {
      const { platform, steps, kapsleCommands } = logged();

      expect((await platform.getRig()).rig.ends('DI')).toContain('MC.02.DI.12');
      expect(steps).toEqual([]);
      expect(kapsleCommands()).toEqual([]);
    });
  });

  test('[test-rig/02 §4] a file with its own configuration can ask for the base one later', async () => {
    onTestFinished(runFast());
    const { platform, steps, install } = await loggedPlatform('MC.03');
    platform.bringOwnConfig();
    install();

    await platform.useBaseConfig();

    expect(steps.map(({ op }) => op)).toEqual(['write', 'restart']);
  });

  test('[test-rig/02 §4] a base configuration that cannot be written rejects with the reason, without a restart', async () => {
    onTestFinished(runFast());
    const { platform, steps, refuseWrites } = await loggedPlatform('MC.02');
    refuseWrites('No space left on device');

    await expect(platform.useBaseConfig()).rejects.toThrow('No space left on device');

    expect(steps).toEqual([]);
  });
});
