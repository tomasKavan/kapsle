/** The base configuration of the rig tests, against the real check of `main` (basics/01 §3.4). */
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { checkConfig } from '@kapsle/main';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { parseRigFile, type DutName } from '@kapsle/rig';
import { expect } from 'vitest';
import { z } from 'zod';

import { addressOf } from '../harness/address-of.js';
import { baseConfigOf, configText, type RigConfig } from '../harness/base-config.js';
import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { REPO } from '../harness/workspace-copy.js';

const config = makeConfig({
  id: 'rig-config',
  title: 'the base configuration of a DUT',
  description: 'What every rig file starts with, by test-rig/02 §1.1 and the wiring of test-rig/01',
});

/** It loads every package it names. */
const TIMEOUT = { timeout: 60_000 };

const DUTS = ['MC.02', 'MC.03'] as const;
const EXAMPLE = path.join(REPO, 'tests/e2e/rig/rig.example.yaml');

/** None of them is a default, so a value that is not taken from `rig.yaml` shows. */
const ENTRY = { ws: 9123, line: '/dev/ttyOfRigYaml' };

/** Built into `kapsle` (basics/01 §1.1), as far as a configuration of the rig needs them. */
const BUILT_INS = [
  'module-sdk',
  'driver-kit',
  'driver-main',
  'driver-kv-store',
  'driver-modbus-io',
  'driver-onewire',
  'driver-dali',
  'hw-definitions',
  'line-kit',
  'modbus-kit',
  'ws-kit',
  'api-ws',
];

const serial = {
  path: z.string(),
  baudRate: z.number(),
  dataBits: z.number(),
  parity: z.string(),
  stopBits: z.number(),
};
const modbusIo = z.object({
  type: z.literal('modbus-io'),
  transport: z.object({ kind: z.literal('modbus-rtu'), ...serial }),
  devices: z.array(z.object({ unit: z.number(), definition: z.string() })),
});
const dali = z.object({
  type: z.literal('dali'),
  ctrl: z.object({ use: z.string() }),
  transport: z.object({
    kind: z.literal('line'),
    line: z.object({ kind: z.literal('serial'), ...serial }),
  }),
});
const typed = z.looseObject({ type: z.string() });
const wsApi = z.looseObject({
  type: z.literal('ws'),
  drivers: z.array(z.string()),
  listen: z.object({ host: z.string().optional(), port: z.number() }),
  extensions: z.array(z.looseObject({ use: z.string() })),
});

const base = (name: DutName): RigConfig => baseConfigOf(name, ENTRY);
/** The drivers of MC.02 that are on a bus. */
const ext = () => modbusIo.parse(base('MC.02').drivers['EXT']);
const air = () => modbusIo.parse(base('MC.02').drivers['AIR']);
/** The only driver of this type on MC.02. */
function driverOf(type: string): unknown {
  const found = Object.values(base('MC.02').drivers).filter((d) => typed.parse(d).type === type);
  expect(found).toHaveLength(1);
  return found[0];
}
/** The only WS API of a DUT. */
function apiOf(name: DutName) {
  const apis = Object.values(base(name).apis);
  expect(apis).toHaveLength(1);
  return wsApi.parse(apis[0]);
}

/** The issues of `main` for the text that goes to the DUT, with the packages of the workspace. */
async function issuesOf(ctx: E2eContext, rigConfig: RigConfig) {
  const builtInRoot = path.join(ctx.dir, 'kapsle/node_modules');
  const systemRoot = path.join(ctx.dir, 'system/node_modules');
  const link = async (root: string, name: string): Promise<void> => {
    await mkdir(path.join(root, '@kapsle'), { recursive: true });
    await symlink(path.join(REPO, 'packages', name), path.join(root, '@kapsle', name));
  };
  for (const name of BUILT_INS) await link(builtInRoot, name);
  // from `kapsle-unipi` (basics/01 §3.3.2)
  await link(systemRoot, 'unipi');
  const stateDir = path.join(ctx.dir, 'state');
  await mkdir(stateDir);
  const staticFile = path.join(ctx.dir, 'config.yaml');
  await writeFile(staticFile, configText(rigConfig));
  return checkConfig({
    builtInRoot,
    systemRoot,
    stateDir,
    kapsleVersion: '1.4.0',
    files: { staticFile, dynamicFile: path.join(stateDir, 'config.dynamic.yaml') },
    log: new FakeLogger(),
  });
}

e2e(config, (test) => {
  test.for(DUTS)(
    '[test-rig/02 §1.1] `main` accepts the configuration: %s',
    TIMEOUT,
    async (name, { ctx }) => {
      expect(await issuesOf(ctx, base(name))).toEqual([]);
    },
  );

  // So that an empty list above means something: a driver, a nested plugin and the role are checked.
  test(
    '[test-rig/02 §1.1] the same check refuses a wrong driver, controller and extension',
    TIMEOUT,
    async ({ ctx }) => {
      const { drivers, apis } = base('MC.02');
      const changed = (entry: unknown, change: Record<string, unknown>) =>
        z.json().parse({ ...typed.parse(entry), ...change });
      const wrong: RigConfig = {
        drivers: {
          ...drivers,
          EXT: changed(drivers['EXT'], { devices: 'none' }),
          DALI1: changed(drivers['DALI1'], { ctrl: { use: 'no-such-controller' } }),
        },
        apis: { ws: changed(apis['ws'], { extensions: [] }) },
      };

      const paths = (await issuesOf(ctx, wrong)).map((issue) => issue.path.slice(0, 3).join('.'));

      expect(paths).toEqual(
        expect.arrayContaining(['drivers.EXT.devices', 'drivers.DALI1.ctrl', 'apis.ws.extensions']),
      );
    },
  );

  test.for(DUTS)('[test-rig/02 §1.1] PLC is the board of the controller: %s', (name) => {
    expect(base(name).drivers['PLC']).toEqual({ type: 'onboard', source: 'autogen' });
  });

  test('[test-rig/02 §1.1] MC.02: the units of EXT are the numbers of the extensions', () => {
    expect(ext().devices.toSorted((a, b) => a.unit - b.unit)).toEqual([
      { unit: 2, definition: 'modbus/unipi/xs51' },
      { unit: 3, definition: 'modbus/unipi/xs11' },
      { unit: 4, definition: 'modbus/unipi/xg18' },
    ]);
  });

  test('[test-rig/01 §2.4] MC.02: EXT is on `line` of rig.yaml, 19200 8E1', () => {
    expect(ext().transport).toEqual({
      kind: 'modbus-rtu',
      path: ENTRY.line,
      baudRate: 19_200,
      dataBits: 8,
      parity: 'even',
      stopBits: 1,
    });
  });

  // Its line settings are not confirmed on the device (#353), so no test fixes them.
  test('[test-rig/02 §1.1] MC.02: AIR is IA.01 as unit 1, on a line of its own', () => {
    expect(air().devices).toEqual([{ unit: 1, definition: 'modbus/unipi/iaq-thc' }]);
    const lines = [
      ext().transport.path,
      air().transport.path,
      dali.parse(driverOf('dali')).transport.line.path,
    ];
    expect(new Set(lines).size).toBe(lines.length);
  });

  test('[16 §2] MC.02: one 1-Wire driver, from the file of autogen', () => {
    expect(driverOf('onewire')).toEqual({ type: 'onewire', source: 'autogen' });
  });

  test('[18 §6] MC.02: one DALI driver, over the serial port of DL.01 with 19200 8E1', () => {
    const { ctrl, transport } = dali.parse(driverOf('dali'));

    expect(ctrl).toEqual({ use: 'dali-foxtron-ASCII' });
    expect(transport.line).toMatchObject({
      baudRate: 19_200,
      dataBits: 8,
      parity: 'even',
      stopBits: 1,
    });
  });

  test('[test-rig/02 §1.1] MC.03: PLC is the only driver, as nothing is on its buses', () => {
    expect(Object.keys(base('MC.03').drivers)).toEqual(['PLC']);
  });

  // `main` does not see it: a definition is looked for when the driver is configured (14 §6).
  test('[test-rig/02 §1.1] `@kapsle/unipi` ships every definition of EXT and AIR', async () => {
    const { kapsle } = z
      .looseObject({
        kapsle: z.looseObject({
          contributes: z.array(z.looseObject({ kind: z.string(), id: z.string() })),
        }),
      })
      .parse(JSON.parse(await readFile(path.join(REPO, 'packages/unipi/package.json'), 'utf8')));
    const shipped = kapsle.contributes
      .filter(({ kind }) => kind === 'hw-definition')
      .map(({ id }) => id);

    for (const { definition } of [...ext().devices, ...air().devices]) {
      expect(shipped).toContain(definition);
    }
  });

  test('[test-rig/02 §1.1] every name the tests use leads to a driver, and a unit, of its DUT', async () => {
    const parsed = parseRigFile(await readFile(EXAMPLE, 'utf8'));
    if (!parsed.ok) throw new Error(parsed.problems.join('\n'));
    const ends = [...parsed.value.wires, ...parsed.value.loops]
      .flatMap(({ from, to }) => [from, to])
      .filter((end) => !/^(?:MC\.01|IE\.01|IE\.05)\./.test(end));
    expect(ends.length).toBeGreaterThan(0);
    const units: Readonly<Record<string, readonly number[]>> = {
      EXT: ext().devices.map(({ unit }) => unit),
      AIR: air().devices.map(({ unit }) => unit),
    };

    // the sensors are in no wire (test-rig/01 §1.3)
    for (const name of [...ends, 'IE.04.1W.01', 'IE.04.1W.03', 'IE.04.1W.07', 'IA.01']) {
      const dut = name.startsWith('MC.03.') ? 'MC.03' : 'MC.02';
      const [, driver = '', unit] = /^(\w+):(\d+)/.exec(addressOf(name)) ?? [];

      expect(Object.keys(base(dut).drivers), name).toContain(driver);
      // the sections of PLC are in the file of autogen
      if (driver !== 'PLC') expect(units[driver], name).toContain(Number(unit));
    }
  });

  // That no second extension decides who may connect is what `main` checks above.
  test.for(DUTS)('[33 §7.1] the WS API is open to everyone by `public`: %s', (name) => {
    expect(apiOf(name).extensions).toContainEqual({ use: 'public' });
  });

  test.for(DUTS)(
    '[33 §10] the WS API listens on `ws` of rig.yaml, for the host of the rig too: %s',
    (name) => {
      const { host = '0.0.0.0', port } = apiOf(name).listen;

      expect(port).toBe(ENTRY.ws);
      expect(['0.0.0.0', '::']).toContain(host);
    },
  );

  test.for(DUTS)('[33 §5] the WS API relays every driver: %s', (name) => {
    const { drivers } = apiOf(name);
    const missing = Object.keys(base(name).drivers).filter((id) => !drivers.includes(id));

    expect(drivers.includes('*') ? [] : missing).toEqual([]);
  });
});
