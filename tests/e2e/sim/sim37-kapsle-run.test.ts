import { readFileSync } from 'node:fs';
import { chmod, cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { linkSocketPath } from '@kapsle/main';
import { driverId } from '@kapsle/module-sdk';
import { expect, vi } from 'vitest';

import { BOOTSTRAP_PORT, takeBootstrapPort } from '../harness/bootstrap-port.js';
import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { installKapsle, MAIN, mainPackage, runKapsle } from '../harness/kapsle-process.js';

const config = makeConfig({
  id: 'kapsle-run',
  title: 'the command `kapsle run` as a process',
  description:
    'the built bin in an install-like layout, in user mode with KAPSLE_HOME (basics/01 §3); ' +
    'the machine must have no /etc/kapsle/config.yaml',
});

const FIXTURE = path.join(MAIN, 'tests/fixtures/modules/module-ok');
/** Built-in packages a daemon needs beside what `kapsle` imports. */
const BUILT_INS = ['@kapsle/driver-kv-store', '@kapsle/driver-main', '@kapsle/api-bootstrap'];
/** Starting a process takes real time. */
const TIMEOUT = { timeout: 30_000 };
const WAIT = { timeout: 15_000, interval: 20 };

const isObject = (x: unknown): x is Readonly<Record<string, unknown>> =>
  typeof x === 'object' && x !== null;

async function world(ctx: E2eContext) {
  const installed = await installKapsle(ctx.dir, BUILT_INS);
  await cp(FIXTURE, path.join(installed.builtInRoot, 'module-ok'), { recursive: true });
  const home = ctx.env.KAPSLE_HOME;
  const configFile = path.join(home, 'config', 'config.yaml');
  await mkdir(path.join(home, 'config'));
  await mkdir(path.join(home, 'state'));
  const events = path.join(ctx.dir, 'events');

  /** The names of the lifecycle events of `module-ok`, in order. */
  const recorded = (): string[] => {
    let text: string;
    try {
      text = readFileSync(events, 'utf8');
    } catch {
      return [];
    }
    return text
      .split('\n')
      .filter((line) => line !== '')
      .map((line): unknown => JSON.parse(line))
      .filter(isObject)
      .map((line) => String(line['event']));
  };

  /** A static file with the one driver `PLC`; a changed `marker` makes a reload reach it. */
  const writeConfig = (marker: string): Promise<void> =>
    writeFile(
      configFile,
      `drivers:\n  PLC: ${JSON.stringify({ type: 'module-ok', name: 'plc', hooks: 'both', marker, events })}\n`,
    );

  function run() {
    const daemon = runKapsle(ctx, installed);

    /** Resolves once `module-ok` has recorded `event`. */
    const seen = (event: string): Promise<void> =>
      vi.waitFor(() => {
        expect(recorded(), daemon.output()).toContain(event);
      }, WAIT);

    return { ...daemon, seen };
  }

  return { run, writeConfig, recorded };
}

e2e(config, (test) => {
  test(
    '[basics/01 §3.1] the package declares the bin `kapsle`, a node script',
    TIMEOUT,
    async () => {
      const { bin } = await mainPackage();

      expect(Object.keys(bin ?? {})).toEqual(['kapsle']);
      const file = path.join(MAIN, bin?.['kapsle'] ?? '');
      expect((await readFile(file, 'utf8')).split('\n')[0]).toBe('#!/usr/bin/env node');
    },
  );

  test(
    '[basics/01 §3.1] `kapsle run` starts the daemon from the directories of its environment',
    TIMEOUT,
    async ({ ctx }) => {
      const { run, writeConfig } = await world(ctx);
      await writeConfig('1');

      const daemon = run();
      await daemon.seen('start:done');

      const socket = linkSocketPath(ctx.env.KAPSLE_RUNTIME_DIR, driverId('PLC'));
      expect((await stat(socket)).isSocket()).toBe(true);
      expect(daemon.child.exitCode).toBeNull();
    },
  );

  test(
    '[basics/01 §3.2] a first start with no config.yaml: the setup page answers, kv is in the state directory',
    // the wait for the port comes on top of the start
    { timeout: 60_000 },
    async ({ ctx }) => {
      const { run } = await world(ctx);
      await takeBootstrapPort();

      const daemon = run();

      await vi.waitFor(async () => {
        expect(daemon.child.exitCode, daemon.output()).toBeNull();
        const page = await fetch(`http://127.0.0.1:${String(BOOTSTRAP_PORT)}/`);
        expect(page.status, daemon.output()).toBe(200);
      }, WAIT);
      const database = path.join(ctx.env.KAPSLE_HOME, 'state', 'kv', 'kv.db');
      await vi.waitFor(async () => {
        expect((await stat(database)).isFile(), daemon.output()).toBe(true);
      }, WAIT);
      expect(daemon.child.exitCode, daemon.output()).toBeNull();
    },
  );

  test('[basics/01 §3.5] SIGHUP reloads the daemon, which stays up', TIMEOUT, async ({ ctx }) => {
    const { run, writeConfig, recorded } = await world(ctx);
    await writeConfig('1');
    const daemon = run();
    await daemon.seen('start:done');

    await writeConfig('2');
    daemon.child.kill('SIGHUP');

    await daemon.seen('reload:done');
    expect(daemon.child.exitCode).toBeNull();
    expect(recorded()).not.toContain('stop');
  });

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    test(
      `[basics/01 §3.5] ${signal} stops the daemon and the process exits 0`,
      TIMEOUT,
      async ({ ctx }) => {
        const { run, writeConfig, recorded } = await world(ctx);
        await writeConfig('1');
        const daemon = run();
        await daemon.seen('start:done');

        daemon.child.kill(signal);

        await expect(daemon.exit, daemon.output()).resolves.toBe(0);
        expect(recorded()).toContain('stop:done');
      },
    );
  }

  test(
    '[basics/01 §3.2] a runtime directory open to others makes `kapsle run` exit 1',
    TIMEOUT,
    async ({ ctx }) => {
      const { run, writeConfig, recorded } = await world(ctx);
      await writeConfig('1');
      await chmod(ctx.env.KAPSLE_RUNTIME_DIR, 0o755);

      const daemon = run();

      await expect(daemon.exit, daemon.output()).resolves.toBe(1);
      expect(recorded()).toEqual([]);
      // the daemon names the directory it refuses
      expect(daemon.output()).toContain(ctx.env.KAPSLE_RUNTIME_DIR);
    },
  );
});
