/** A real daemon that serves the Inspector, over a simulated unit with relays (basics/03 §2.3). */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { SimUnit } from '@kapsle/simulator';
import { expect, onTestFinished, vi } from 'vitest';

import { createE2eContext, type E2eContext } from './context.js';
import type { E2eConfig } from './define.js';
import { DutApi } from './dut-api.js';
import { installKapsle, runKapsle } from './kapsle-process.js';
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
}

/**
 * Starts a daemon with the api `ws`, its extension `inspector` and the driver `ext1`, on a free port
 * and in directories of its own. Resolves once the relays can be read. All of it is gone after the
 * test.
 */
export async function startNode(config: E2eConfig): Promise<UiNode> {
  const ctx = await createE2eContext();
  // first, so that it runs last
  onTestFinished(() => ctx.dispose());
  const sim = await startSimulator({
    transport: 'tcp',
    units: [{ id: UNIT, map: 'extensions/Extension_xS11' }],
  });
  if (sim.endpoint.kind !== 'tcp') throw new Error('a TCP line was asked for');

  const port = await freePort();
  const url = `http://${HOST}:${String(port)}`;
  await writeConfig(ctx, {
    drivers: {
      ext1: {
        type: 'modbus-io',
        transport: { kind: 'modbus-tcp', host: sim.endpoint.host, port: sim.endpoint.port },
        devices: [{ unit: UNIT, definition: 'modbus/unipi/xs11' }],
      },
    },
    apis: {
      ws: {
        type: 'ws',
        drivers: ['*'],
        listen: { host: HOST, port },
        // the page has this origin, and the upgrade to `/ws` takes no other one (33 §2)
        publicUrl: url,
        mdns: false,
        extensions: [{ use: 'inspector' }],
      },
    },
  });
  await runNode(ctx, config, () => untilUp(port));

  const unit = sim.unit(UNIT);
  return {
    url,
    port,
    sim: { relay: (n) => unit.get(`Relay Output 1.${String(n)}`) === true, unit },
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
  await runNode(ctx, config, () => untilSetup(port));
  return { url: `http://${HOST}:${String(port)}` };
}

/** Starts the daemon on the configuration in `ctx`. Resolves when `up` does. */
async function runNode(ctx: E2eContext, config: E2eConfig, up: () => Promise<void>): Promise<void> {
  const daemon = runKapsle(ctx, await installKapsle(ctx.dir, BUILT_INS));
  const ended = daemon.exit.then((code) => {
    throw new Error(`it ended with ${String(code)}`);
  });
  try {
    await Promise.race([up(), ended]);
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

async function untilUp(port: number): Promise<void> {
  const api = new DutApi(`ws://${HOST}:${String(port)}/ws`, START_DEADLINE_MS);
  try {
    await vi.waitFor(() => api.get(LAST_UP), { timeout: START_DEADLINE_MS, interval: 50 });
  } finally {
    api.close();
  }
}
