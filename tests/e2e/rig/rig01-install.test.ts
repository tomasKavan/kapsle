/**
 * The packages on a real controller. The job `rig` cleans the DUT before this file, but not before
 * its second try (test-rig/02 §4). So each case asserts a state, and not what a command changed.
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { DutName } from '@kapsle/rig';
import { beforeAll, expect, inject } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';

import { configText } from '../harness/base-config.js';
import { e2e, makeConfig } from '../harness/define.js';
import type { Dut } from '../harness/dut.js';
import { platform } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig01-install',
  title: 'Install',
  description:
    'The packages install, autogen finds the board, the WS API answers, and the unit starts, ' +
    'stops, restarts and reloads',
});

// there is no `kapsle` to configure yet
platform.bringOwnConfig();

/** In the archive of the run, beside `tests/` (test-rig/03 §3). */
const RELEASE = fileURLToPath(new URL('../../../release/', import.meta.url));
/** On the DUT. */
const UPLOADS = '/tmp/kapsle-rig01';

// Our own choices, not measured: generous upper bounds (test-rig/02 §4).
const INSTALL_MS = 10 * 60_000;
/** Both copies, the install, and reserve. */
const PREPARE_MS = INSTALL_MS + 5 * 60_000;
/** A start and the handshake of every section. */
const READY = { timeout: 2 * 60_000, interval: 1_000 };

/** The boards by section (14 §4), and so the units of `PLC`. */
const BOARDS: Readonly<Record<DutName, readonly string[]>> = {
  'MC.02': ['00', '13'],
  'MC.03': ['00', '08', '08'],
};
const DUT = inject('rigDut') === 'MC.03' ? 'MC.03' : 'MC.02';

/** Runs a command that must succeed. */
async function output(dut: Dut, command: string, deadlineMs?: number): Promise<string> {
  const result = await dut.run(command, deadlineMs);
  if (!result.ok) throw new Error(`${command}: ${JSON.stringify(result)}`);
  return result.stdout.trim();
}

/** The packages of the release: name → file. */
async function releasePackages(): Promise<ReadonlyMap<string, string>> {
  const names = await readdir(RELEASE);
  return new Map(
    ['kapsle', 'kapsle-unipi'].map((name) => {
      const files = names.filter((file) => file.startsWith(`${name}_`) && file.endsWith('.deb'));
      const [file] = files;
      if (file === undefined || files.length > 1) {
        throw new Error(`${RELEASE} has ${String(files.length)} packages ${name}`);
      }
      return [name, file];
    }),
  );
}

/** A file that autogen writes. Its script may still run when apt has ended. */
async function autogenFile(dut: Dut, name: string): Promise<unknown> {
  const file = `/etc/kapsle/${name}`;
  await expect.poll(() => dut.run(`test -s ${file}`), READY).toMatchObject({ ok: true });
  return parse(await output(dut, `cat ${file}`));
}

/** `active`, `inactive`, `failed`, … */
async function unitState(dut: Dut): Promise<string> {
  const result = await dut.run('systemctl is-active kapsle');
  // it ends with an error for every state but `active`
  if (!result.ok && result.kind !== 'failed') throw new Error(result.message);
  return result.stdout.trim();
}

/** The process of the daemon; 0 when there is none. */
const mainPid = async (dut: Dut): Promise<number> =>
  Number(await output(dut, 'systemctl show --property=MainPID --value kapsle'));

/** An API answers on this port of the DUT (33 §8). Asked there, so that "no" needs no long wait. */
async function isHealthy(dut: Dut, port: number): Promise<boolean> {
  const url = `http://127.0.0.1:${String(port)}/health`;
  const result = await dut.run(`curl --silent --fail --max-time 10 ${url}`);
  // a DUT that does not answer over SSH says nothing about the API
  if (!result.ok && result.kind !== 'failed') throw new Error(result.message);
  return result.ok;
}

/** An input has more fields beside its value (12 §11.1). */
const inputValue = z.looseObject({ value: z.boolean() });

/** The first digital input of each section has a value: the API and the driver `PLC` work. */
async function expectInputs(dut: Dut): Promise<void> {
  for (const index of BOARDS[DUT].keys()) {
    const address = `PLC:${String(index + 1)}.unipi.di.01`;
    // `unreachable` until the handshake of the section has passed (14 §6)
    const hasValue = async (): Promise<boolean> =>
      inputValue.safeParse(await dut.get(address).catch(() => undefined)).success;
    await expect.poll(hasValue, { ...READY, message: address }).toBe(true);
  }
}

const wsEntry = z.looseObject({
  type: z.literal('ws'),
  listen: z.looseObject({ port: z.number() }),
});

/** `kapsle` with the base configuration, running, whatever the case before left. */
async function onBaseConfig() {
  await platform.useBaseConfig();
  const { dut, baseConfig } = await platform.getRig();
  const api = wsEntry.parse(baseConfig.apis['ws']);
  return { dut, baseConfig, api, port: api.listen.port };
}

e2e(config, (test) => {
  beforeAll(async () => {
    const { dut } = await platform.getRig();
    const files = [...(await releasePackages()).values()];
    await output(dut, `rm -rf ${UPLOADS} && mkdir ${UPLOADS}`);
    for (const file of files) await dut.copyFile(path.join(RELEASE, file), `${UPLOADS}/${file}`);
    await output(
      dut,
      `cd ${UPLOADS} && DEBIAN_FRONTEND=noninteractive apt-get install -y ./*.deb`,
      INSTALL_MS,
    );
  }, PREPARE_MS);

  test('[test-rig/03 §3] both packages of the release are installed', async () => {
    const { dut } = await platform.getRig();

    for (const [name, file] of await releasePackages()) {
      const [, version = ''] = file.split('_');
      const installed = await output(
        dut,
        `dpkg-query --show --showformat='\${db:Status-Status} \${Version}' ${name}`,
      );
      expect(installed, name).toBe(`installed ${version}`);
    }
  });

  test('[14 §4] autogen finds the boards of the controller, as units from 1', async () => {
    const { dut } = await platform.getRig();

    const { devices } = z
      .looseObject({
        devices: z.array(z.looseObject({ unit: z.number(), boardCode: z.string() })),
      })
      .parse(await autogenFile(dut, 'autogen-onboard.yaml'));

    expect(devices.map(({ unit, boardCode }) => ({ unit, boardCode }))).toEqual(
      BOARDS[DUT].map((boardCode, i) => ({ unit: i + 1, boardCode })),
    );
  });

  // `setup-dut.sh` installs `owserver` on MC.02 only: MC.03 has no sensor.
  test.runIf(DUT === 'MC.02')('[16 §3] autogen finds `owserver` for the 1-Wire bus', async () => {
    const { dut } = await platform.getRig();

    expect(await autogenFile(dut, 'autogen-onewire.yaml')).toMatchObject({
      transport: { kind: 'owserver', host: '127.0.0.1', port: 4304 },
    });
  });

  test('[test-rig/02 §4.1] the WS API answers, and an input of each section has a value', async () => {
    const { dut } = await onBaseConfig();

    await expectInputs(dut);
  });

  test('[basics/01 §3.3.1] the unit stops and starts', async () => {
    const { dut, port } = await onBaseConfig();
    expect(await isHealthy(dut, port)).toBe(true);

    await output(dut, 'systemctl stop kapsle');

    expect(await unitState(dut)).toBe('inactive');
    expect(await isHealthy(dut, port)).toBe(false);

    await output(dut, 'systemctl start kapsle');

    expect(await unitState(dut)).toBe('active');
    await expectInputs(dut);
  });

  test('[basics/01 §3.3.1] the unit restarts as a new process', async () => {
    const { dut } = await onBaseConfig();
    const before = await mainPid(dut);
    expect(before).toBeGreaterThan(0);

    await dut.restart();

    const after = await mainPid(dut);
    expect(after).toBeGreaterThan(0);
    expect(after).not.toBe(before);
    await expectInputs(dut);
  });

  test('[basics/01 §3.3.1] the unit reloads: the same process, with the changed configuration', async () => {
    const { dut, baseConfig, api, port } = await onBaseConfig();
    const before = await mainPid(dut);
    expect(before).toBeGreaterThan(0);
    const second = port + 1;
    expect(await isHealthy(dut, second)).toBe(false);
    const more = { ...api, listen: { ...api.listen, port: second } };
    await dut.writeConfig(
      configText({ ...baseConfig, apis: { ...baseConfig.apis, ws2: z.json().parse(more) } }),
    );

    await output(dut, 'systemctl reload kapsle');

    await expect.poll(() => isHealthy(dut, second), READY).toBe(true);
    expect(await mainPid(dut)).toBe(before);
    expect(await isHealthy(dut, port)).toBe(true);
    await expectInputs(dut);
  });
});
