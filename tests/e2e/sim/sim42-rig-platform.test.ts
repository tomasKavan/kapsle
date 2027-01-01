/** `getRig()` over the fakes of `@kapsle/rig`: there is no simulator of the rig (basics/03 §1). */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { DutName, Name } from '@kapsle/rig';
import { FakeDutSsh, FakeHostIo, type FakeRigCall } from '@kapsle/rig/testing';
import { afterAll, beforeAll, describe, expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { createRigPlatform, startOnRig, type RigPlatform } from '../harness/platform-rig.js';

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
});
