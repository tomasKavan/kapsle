/** A real daemon that serves the Inspector, over a simulated unit with relays (basics/03 §2.3). */
import { cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SimUnit } from '@kapsle/simulator';
import { expect, onTestFinished, vi } from 'vitest';
import { z } from 'zod';

import { createE2eContext, type E2eContext } from './context.js';
import type { E2eConfig } from './define.js';
import { DutApi } from './dut-api.js';
import {
  installKapsle,
  runKapsle,
  type KapsleInstall,
  type KapsleProcess,
} from './kapsle-process.js';
import { startSimulator } from './platform-sim.js';
import { freePort, http } from './ws.js';

/** Built-in packages the node needs beside what `kapsle` imports. */
const BUILT_INS = [
  '@kapsle/api-bootstrap',
  '@kapsle/api-ws',
  '@kapsle/driver-kv-store',
  '@kapsle/driver-main',
  '@kapsle/driver-modbus-io',
  '@kapsle/driver-system',
  '@kapsle/ui',
  '@kapsle/unipi',
];

/** Each directory is a package of Inspector plugins (basics/03 §2.1). */
const PLUGINS = fileURLToPath(new URL('../ui/plugins/', import.meta.url));
const packageJson = z.looseObject({ name: z.string() });
const GENERATION = 'gen-0001';

const HOST = '127.0.0.1';
const UNIT = 1;
/** Answers only when the daemon, its API, the driver and the unit are all up. */
const LAST_UP = `ext1:${String(UNIT)}.unipi.ro.01`;
/** Our own choice, not measured: a generous upper bound. */
const START_DEADLINE_MS = 30_000;

/** The simulated Extension xS11 behind the driver `ext1`. */
export interface NodeSim {
  /** Whether relay `n` is on, from 1. Its address is `ext1:1.unipi.ro.0<n>`. */
  relay(n: number): boolean;
  /** All of the unit, by the names of its register map (simulator/03 §2). */
  readonly unit: SimUnit;
}

export interface UiNode {
  /** As `http://127.0.0.1:8401`. */
  readonly url: string;
  readonly port: number;
  readonly sim: NodeSim;
  /** Ends the daemon; the simulated unit goes on. */
  stop(): Promise<void>;
  /** Starts it again on the same port and files. Resolves once its drivers can be read. */
  start(): Promise<void>;
}

/** What a node has beside the api and the driver. */
export interface UiNodeOptions {
  /** Directories of `tests/e2e/ui/plugins/`, installed as packages of the user. */
  readonly plugins?: readonly string[];
  /** The id of a driver of type `system`. Left out: there is none. */
  readonly system?: string;
  /** More drivers by their id, such as one of a package in `plugins`. */
  readonly drivers?: Readonly<Record<string, { readonly type: string }>>;
  /** From `freePort()`, for a test that needs the port before the node starts. Left out: a new one. */
  readonly port?: number;
}

/**
 * Starts a daemon with the api `ws`, its extensions `public` and `inspector`, and the driver `ext1`,
 * on a free port and in directories of its own. Resolves once its drivers can be read. All of it is
 * gone after the test.
 */
export async function startNode(
  config: E2eConfig,
  { plugins = [], system, drivers = {}, port: reserved }: UiNodeOptions = {},
): Promise<UiNode> {
  // before the rest, so that it is kept until the daemon and its directory are gone
  const port = reserved ?? (await freePort());
  const ctx = await createE2eContext();
  // before the daemon starts, so that it runs after its end
  onTestFinished(() => ctx.dispose());
  const sim = await startSimulator({
    transport: 'tcp',
    units: [{ id: UNIT, map: 'extensions/Extension_xS11' }],
  });
  if (sim.endpoint.kind !== 'tcp') throw new Error('a TCP line was asked for');

  const url = `http://${HOST}:${String(port)}`;
  await writeConfig(ctx, {
    drivers: {
      ext1: {
        type: 'modbus-io',
        transport: { kind: 'modbus-tcp', host: sim.endpoint.host, port: sim.endpoint.port },
        devices: [{ unit: UNIT, definition: 'modbus/unipi/xs11' }],
      },
      ...(system === undefined ? {} : { [system]: { type: 'system' } }),
      ...drivers,
    },
    apis: {
      ws: {
        type: 'ws',
        drivers: ['*'],
        listen: { host: HOST, port },
        publicUrl: url,
        mdns: false,
        extensions: [{ use: 'public' }, { use: 'inspector' }],
      },
    },
  });
  await installPlugins(ctx, plugins);
  const installed = await installKapsle(ctx.dir, BUILT_INS);
  const lastUp = [
    LAST_UP,
    ...(system === undefined ? [] : [`${system}:info`]),
    ...Object.keys(drivers).map((id) => `${id}:$introspect`),
  ];
  const run = (): Promise<KapsleProcess> =>
    runNode(ctx, installed, config, () => untilUp(port, lastUp));
  let daemon = await run();

  const unit = sim.unit(UNIT);
  return {
    url,
    port,
    sim: { relay: (n) => unit.get(`Relay Output 1.${String(n)}`) === true, unit },
    stop: async () => {
      daemon.child.kill('SIGTERM');
      await daemon.exit;
    },
    start: async () => {
      daemon = await run();
    },
  };
}

/** A node before its setup: only `bootstrap` listens (03 §6). */
export interface SetupNode {
  /** Of the setup page. As `http://127.0.0.1:8088`. */
  readonly url: string;
}

/**
 * Starts a daemon in dynamic mode with the driver `sys`, no ws api and `bootstrap` on a free port.
 * Resolves once the setup can be sent. All of it is gone after the test.
 */
export async function startSetupNode(
  config: E2eConfig,
  enabled: 'auto' | 'always',
): Promise<SetupNode> {
  const ctx = await createE2eContext();
  // first, so that it runs last
  onTestFinished(() => ctx.dispose());
  const port = await freePort();
  await writeConfig(ctx, {
    main: { dynamicConfig: true, bootstrap: { enabled, listen: { host: HOST, port } } },
    drivers: { sys: { type: 'system' } },
    apis: {},
  });
  const installed = await installKapsle(ctx.dir, BUILT_INS);
  await runNode(ctx, installed, config, () => untilSetup(port));
  return { url: `http://${HOST}:${String(port)}` };
}

/** Starts the daemon on the configuration in `ctx`. Resolves when `up` does. */
async function runNode(
  ctx: E2eContext,
  installed: KapsleInstall,
  config: E2eConfig,
  up: () => Promise<void>,
): Promise<KapsleProcess> {
  const daemon = runKapsle(ctx, installed);
  const ended = daemon.exit.then((code) => {
    throw new Error(`it ended with ${String(code)}`);
  });
  try {
    await Promise.race([up(), ended]);
    return daemon;
  } catch (error) {
    throw new Error(
      `the node of '${config.id}' did not start: ${String(error)}\n${daemon.output()}`,
      { cause: error },
    );
  }
}

/** JSON is YAML too. */
async function writeConfig(ctx: E2eContext, config: unknown): Promise<void> {
  const home = ctx.env.KAPSLE_HOME;
  await mkdir(path.join(home, 'config'));
  await mkdir(path.join(home, 'state'));
  await writeFile(path.join(home, 'config', 'config.yaml'), JSON.stringify(config));
}

/**
 * The page is served while the link of `bootstrap` to `main` may still connect, and a POST is then
 * 503 (29 §8). One that `main` refuses as invalid shows that the link is up, and changes nothing.
 */
async function untilSetup(port: number): Promise<void> {
  const invalid = {
    port,
    method: 'POST',
    path: '/setup',
    headers: { 'content-type': 'application/json' },
    // no port is this high
    body: JSON.stringify({ host: HOST, port: 70_000 }),
  };
  await vi.waitFor(
    async () => {
      expect((await http(invalid)).status).toBe(422);
    },
    { timeout: START_DEADLINE_MS, interval: 50 },
  );
}

/** Copies them into the user root, a generation that `current` links to (04 §9.1, §9.2). */
async function installPlugins(ctx: E2eContext, plugins: readonly string[]): Promise<void> {
  if (plugins.length === 0) return;
  const root = path.join(ctx.env.KAPSLE_HOME, 'state', 'plugins');
  for (const plugin of plugins) {
    const from = path.join(PLUGINS, plugin);
    const { name } = packageJson.parse(
      JSON.parse(await readFile(path.join(from, 'package.json'), 'utf8')),
    );
    await cp(from, path.join(root, GENERATION, 'node_modules', name), { recursive: true });
  }
  await symlink(GENERATION, path.join(root, 'current'));
}

/** @param addresses each can be read when it resolves */
async function untilUp(port: number, addresses: readonly string[]): Promise<void> {
  const api = new DutApi(`ws://${HOST}:${String(port)}/ws`, START_DEADLINE_MS);
  try {
    await vi.waitFor(() => Promise.all(addresses.map((address) => api.get(address))), {
      timeout: START_DEADLINE_MS,
      interval: 50,
    });
  } finally {
    api.close();
  }
}
