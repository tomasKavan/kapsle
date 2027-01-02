import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { createOnboardPlugin, type OnboardKit } from '@kapsle/driver-onboard';
import { driverKit } from '@kapsle/driver-kit';
import { hwDefinitionKind, loadDefinition, type HwDefinitionPlugin } from '@kapsle/hw-definitions';
import { startDaemon } from '@kapsle/main';
import {
  binderKind,
  createHwModbusKit,
  createModbusTransport,
  handshakeKind,
} from '@kapsle/modbus-kit';
import {
  address,
  createKit,
  driverId,
  millis,
  tail,
  Values,
  type Method,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext } from '@kapsle/module-sdk/testing';
import { startSim } from '@kapsle/simulator';
import * as unipi from '@kapsle/unipi';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { RunningClock } from '../harness/modbus-kit.js';
import { freePort, openSession } from '../harness/ws.js';
import { ask } from '../harness/ws-upload.js';

const config = makeConfig({
  id: 'onboard',
  title: 'the `onboard` driver on a simulated Patron section and a simulated Neuron',
  description: 'section 1 of an M527 and a whole L203, over the real Modbus engine (14 §10)',
});

const PACKAGES = fileURLToPath(new URL('../../../packages/', import.meta.url));
const BRAIN = 'modbus/unipi/brain-s107';
const BOARD_08 = 'modbus/unipi/board-16di14ro';
/** Starting threads and scanning take real time. */
const TIMEOUT = { timeout: 60_000 };
const WAIT = { timeout: 20_000, interval: 50 };

/** The first sections of `map` as units from 1, one for each definition. */
async function controller(map: string, definitions: readonly string[]) {
  const sim = await startSim({
    transport: 'tcp',
    units: definitions.map((_, i) => ({ id: i + 1, map, section: i + 1 })),
  });
  onTestFinished(() => sim.close());
  if (sim.endpoint.kind === 'serial') throw new Error('a TCP line was asked for');
  const { host, port } = sim.endpoint;
  return {
    sim,
    manual: {
      source: 'manual',
      transport: { kind: 'modbus-tcp', host, port },
      devices: definitions.map((definition, i) => ({ unit: i + 1, definition })),
    } as const,
  };
}

/** A simulated section 1 of an M527 as unit 1. */
const section = () => controller('patron/Patron_M527', [BRAIN]);

interface Manifest {
  readonly name: string;
  readonly kapsle: {
    readonly contributes: readonly {
      readonly kind: string;
      readonly id: string;
      readonly export: string;
    }[];
  };
}
const isManifest = (value: unknown): value is Manifest =>
  typeof value === 'object' && value !== null && 'kapsle' in value;

type Factory = (kit: unknown) => unknown;
const isFactory = (value: unknown): value is Factory => typeof value === 'function';
const isDefinitionFactory = (value: unknown): value is HwDefinitionPlugin =>
  typeof value === 'function';

/** What `@kapsle/unipi` contributes, in the registry of a fake context. */
async function unipiContext() {
  const root = path.join(PACKAGES, 'unipi/');
  const manifest: unknown = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  if (!isManifest(manifest)) throw new Error('not the manifest');
  const ctx = fakeContext();
  const exported: Readonly<Record<string, unknown>> = unipi;
  const kits: Readonly<Record<string, () => unknown>> = {
    device: () => createKit('device'),
    'modbus-binder': () => createKit('modbus-binder', { definition: binderKind }),
    'modbus-handshake': () => createKit('modbus-handshake', { definition: handshakeKind }),
  };
  for (const { kind, id, export: name } of manifest.kapsle.contributes) {
    // The driver is built by the test itself, over its own context.
    if (kind === 'driver') continue;
    const factory = exported[name];
    if (kind === 'hw-definition') {
      if (!isDefinitionFactory(factory)) throw new Error(`no factory ${name}`);
      const plugin = await factory(createKit('hw-definition', { definition: hwDefinitionKind }));
      ctx.plugins.add(kind, id, plugin, {
        forms: {},
        package: manifest.name,
        version: '0.0.0',
        root,
      });
      continue;
    }
    const kit = kits[kind];
    if (kit === undefined || !isFactory(factory)) throw new Error(`no factory ${name}`);
    const plugin = await factory(kit());
    if (typeof plugin !== 'object' || plugin === null) throw new Error(`no plugin ${id}`);
    ctx.plugins.add(kind, id, plugin);
  }
  // Stands in for the plugin of 12 §11.4, which `modbus-kit` does not export.
  const { device, reading } = createKit('device');
  const typeInfo = device('modbus-kit.typeInfo', {
    '@': reading(
      Values.struct({
        definition: Values.string(),
        vendor: Values.string(),
        device: Values.string(),
        name: Values.string(),
      }),
    ),
  });
  ctx.plugins.add('device', typeInfo.kind, typeInfo);
  return ctx;
}

/** The daemon over the packages of the workspace, its `PLC` reading `autogen-onboard.yaml`. */
async function daemon(dir: string, home: string, runtime: string, autogen: unknown) {
  const builtInRoot = path.join(dir, 'node_modules');
  await mkdir(path.join(builtInRoot, '@kapsle'), { recursive: true });
  for (const name of [
    'module-sdk',
    'driver-kit',
    'driver-main',
    'hw-definitions',
    'modbus-kit',
    'ws-kit',
    'api-ws',
    'unipi',
    'driver-kv-store',
  ]) {
    await symlink(path.join(PACKAGES, name), path.join(builtInRoot, '@kapsle', name));
  }
  const configDir = path.join(home, 'config');
  const stateDir = path.join(home, 'state');
  await mkdir(configDir);
  await mkdir(stateDir);
  const port = await freePort();
  await writeFile(
    path.join(configDir, 'config.yaml'),
    JSON.stringify({
      drivers: { PLC: { type: 'onboard', source: 'autogen' } },
      apis: {
        ws: {
          type: 'ws',
          drivers: ['PLC'],
          listen: { host: '127.0.0.1', port },
          mdns: false,
          extensions: [{ use: 'public' }],
        },
      },
    }),
  );
  await writeFile(path.join(configDir, 'autogen-onboard.yaml'), JSON.stringify(autogen));
  let log = '';
  const result = await startDaemon(
    {
      builtInRoot,
      stateDir,
      configDir,
      kapsleVersion: '1.4.0',
      runtime: { mode: 'user', override: runtime },
    },
    {
      stdout: new Writable({
        write(chunk, _encoding, done) {
          log += String(chunk);
          done();
        },
      }),
    },
  );
  if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}\n${log}`);
  onTestFinished(() => result.daemon.stop());
  return { port, log: () => log };
}

/** The driver, configured and started. `reads` waits until a `GET` answers `body`. */
async function started({ manual }: Pick<Awaited<ReturnType<typeof controller>>, 'manual'>) {
  const base = await unipiContext();
  const clock = new RunningClock();
  /** Moves the clock of the requests to the engine's, so that a deadline means the same to both. */
  const syncClock = () => base.clock.advance(millis(clock.now() - base.clock.now()));
  await syncClock();
  const kit = createKit<OnboardKit>('driver', {
    hostKits: {
      driver: {
        driverKit,
        modbus: { createModbusTransport, createHwModbusKit, loadDefinition },
        line: {},
      },
      api: { ws: {} },
    },
    plugins: base.plugins,
  });
  const plugin = await createOnboardPlugin()(kit);
  const driver = plugin.createInstance({ ...base, clock });
  await driver.configure(manual);
  onTestFinished(() => driver.stop());
  await driver.start();

  const request = async (verb: Method, at: string, payload?: Value) => {
    // The engine's clock runs on by itself: a late request would have no time left.
    await syncClock();
    return base.messaging.request({
      address: address(driverId('self'), tail(at)),
      method: verb,
      ...(payload === undefined ? {} : { payload }),
    });
  };
  const reads = (at: string, body: unknown) =>
    vi.waitFor(async () => {
      expect(await request('GET', at)).toMatchObject({ ok: true, body });
    }, WAIT);
  return { request, reads };
}

e2e(config, (test) => {
  test(
    '[14 §10] board `00`: configure, handshake, ready; a `di` is read, a `do` set and read back',
    TIMEOUT,
    async () => {
      const { sim, manual } = await section();
      const { request, reads } = await started({ manual });

      sim.unit(1).set('Digital Input 1.1', true);
      await reads('1.unipi.di.01', { value: true });

      const set = await request('SET', '1.unipi.do.01', { mode: 'bool', value: true });
      expect(set).toMatchObject({ ok: true });
      expect(sim.unit(1).get('Digital Output 1.1')).toBe(true);
      await reads('1.unipi.do.01', { mode: 'bool', value: true });
    },
  );

  test(
    '[14 §10] a Neuron L203: its three units are ready; in section 3 a `di` is read, an `ro` switched and read back',
    TIMEOUT,
    async () => {
      const { sim, manual } = await controller('neuron/Neuron_L203', [BRAIN, BOARD_08, BOARD_08]);
      const { request, reads } = await started({ manual });

      // A unit answers only after its handshake has passed.
      for (const unit of ['1', '2', '3']) await reads(`${unit}.unipi.di.01`, { value: false });

      sim.unit(3).set('Digital Input 3.1', true);
      await reads('3.unipi.di.01', { value: true });
      await reads('2.unipi.di.01', { value: false });

      const set = await request('SET', '3.unipi.ro.01', true);
      expect(set).toMatchObject({ ok: true });
      expect(sim.unit(3).get('Relay Output 3.1')).toBe(true);
      expect(sim.unit(2).get('Relay Output 2.1')).toBe(false);
      await reads('3.unipi.ro.01', true);
    },
  );

  test(
    '[14 §10] a simulated Patron input is read over the WS API (daemon, `source: autogen`, `onboard` of `unipi`)',
    TIMEOUT,
    async ({ ctx }) => {
      const { sim, manual } = await section();
      sim.unit(1).set('Digital Input 1.2', true);
      const { port, log } = await daemon(ctx.dir, ctx.env.KAPSLE_HOME, ctx.env.KAPSLE_RUNTIME_DIR, {
        schema: 1,
        generatedAt: '2026-09-24T10:03:00Z',
        generatedBy: 'run.d',
        fingerprint: 'sha256:3a1c',
        transport: manual.transport,
        devices: [{ unit: 1, definition: BRAIN, boardCode: '00' }],
      });
      const session = await openSession(port);

      await vi.waitFor(async () => {
        const answer = await ask(session, 'PLC:1.unipi.di.02', undefined, 'GET');
        expect(answer, log()).toMatchObject({ ok: true, body: { value: true } });
      }, WAIT);
    },
  );
});
