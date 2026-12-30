import { cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  createRunnerFactory,
  createWorkerHandle,
  startDaemon,
  type Placement,
  type WorkerHandle,
} from '@kapsle/main';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { startSimulator } from '../harness/platform-sim.js';

const config = makeConfig({
  id: 'serial-placement',
  title: 'a serial line in the daemon',
  description: 'the real `modbus-kit` driver on a simulated serial line (02 §9, 11 §8)',
});

const PACKAGES = fileURLToPath(new URL('../../../packages/', import.meta.url));
const MODULES = path.join(PACKAGES, 'main/tests/fixtures/modules');
const TIMEOUT = { timeout: 30_000 };
const WAIT = { timeout: 15_000, interval: 20 };

/** An api that reads two holding registers over `MODBUS_RAW` of `LINE1` and writes the answer. */
const CALLER = `
import { writeFileSync } from 'node:fs';
import { MODBUS_RAW } from '@kapsle/modbus-kit';
import { address, driverId, remoteDevice, tail } from '@kapsle/module-sdk';

export default ({ Values }) => ({
  meta: { label: { en: 'Caller' } },
  config: Values.struct({ answer: Values.string() }),
  isConfigEqual: () => true,
  createInstance(ctx) {
    let file;
    let done = false;
    const read = async () => {
      const line = remoteDevice(ctx, address(driverId('LINE1'), tail('raw')), MODBUS_RAW).fields;
      while (!done) {
        try {
          const outcome = await line.readHoldingRegisters.call({ unitId: 3, address: 100, count: 2 });
          if (outcome.ok) {
            done = true;
            writeFileSync(file, JSON.stringify(outcome.result));
          }
        } catch {
          // the driver is not ready yet
        }
        if (!done) await ctx.clock.sleep(50);
      }
    };
    return {
      async configure(next) {
        file = next.answer;
      },
      async start() {
        void read();
      },
      async drain() {
        done = true;
      },
      async stop() {},
    };
  },
});
`;

/** A `node_modules` with the real `module-sdk` and `modbus-kit`, the fixture kv and `main`. */
async function builtIns(root: string): Promise<void> {
  await mkdir(path.join(root, '@kapsle'), { recursive: true });
  for (const name of ['module-sdk', 'modbus-kit']) {
    await symlink(path.join(PACKAGES, name), path.join(root, '@kapsle', name), 'dir');
  }
  for (const name of ['module-kv-store', 'module-main']) {
    await cp(path.join(MODULES, name), path.join(root, name), { recursive: true });
  }
  const caller = path.join(root, 'module-caller');
  await mkdir(path.join(caller, 'dist'), { recursive: true });
  await writeFile(
    path.join(caller, 'package.json'),
    JSON.stringify({
      name: 'module-caller',
      version: '1.0.0',
      type: 'module',
      kapsle: {
        manifest: 2,
        contributes: [{ kind: 'api', id: 'module-caller', path: './dist/index.js' }],
      },
    }),
  );
  await writeFile(path.join(caller, 'dist', 'index.js'), CALLER);
}

/** Where the instance of one thread or process runs. */
interface Hosted {
  readonly placement: Placement;
  readonly pid: number | undefined;
}

/** The real handle; the instance it is spawned for is kept by id. */
function watched(placement: Placement, hosted: Map<string, Hosted>): WorkerHandle {
  const real = createWorkerHandle(placement);
  onTestFinished(() => real.terminate());
  let first = true;
  return {
    ...real,
    postMessage: (msg) => {
      // the first message is the one of `spawn` (02 §8), which names the instance
      if (first && typeof msg === 'object' && msg !== null && 'id' in msg) {
        const id = typeof msg.id === 'string' ? msg.id : '';
        hosted.set(id, { placement, pid: real.pid });
        // The serial binding would abort the test's own process (13 §3): fail before that.
        if (id === 'LINE1' && placement === 'worker_thread') {
          throw new Error('LINE1, a serial line, is spawned in a worker_thread');
        }
      }
      first = false;
      real.postMessage(msg);
    },
  };
}

e2e(config, (test) => {
  test(
    '[11 §9] a `modbus-rtu` line with no `run` answers a `CALL` on `MODBUS_RAW` from `child_process`',
    TIMEOUT,
    async ({ ctx }) => {
      const sim = await startSimulator({ transport: 'serial', units: [] });
      sim.addUnit(3, { holdingRegisters: { 100: 11, 101: 22 } });
      if (sim.endpoint.kind !== 'serial') throw new Error('a serial line was asked for');

      const builtInRoot = path.join(ctx.dir, 'node_modules');
      await builtIns(builtInRoot);
      const configDir = path.join(ctx.env.KAPSLE_HOME, 'config');
      const stateDir = path.join(ctx.env.KAPSLE_HOME, 'state');
      await mkdir(configDir);
      await mkdir(stateDir);
      const answer = path.join(ctx.dir, 'answer.json');
      const transport = { kind: 'modbus-rtu', path: sim.endpoint.path, baudRate: 19200 };
      // JSON is YAML
      await writeFile(
        path.join(configDir, 'config.yaml'),
        JSON.stringify({
          drivers: { LINE1: { type: 'modbus-kit', transport } },
          apis: { caller: { type: 'module-caller', drivers: ['LINE1'], answer } },
        }),
      );

      const hosted = new Map<string, Hosted>();
      let log = '';
      const result = await startDaemon(
        {
          builtInRoot,
          stateDir,
          configDir,
          kapsleVersion: '1.4.0',
          runtime: { mode: 'user', override: ctx.env.KAPSLE_RUNTIME_DIR },
        },
        {
          stdout: new Writable({
            write(chunk, _encoding, done) {
              log += String(chunk);
              done();
            },
          }),
          createRunnerFactory: (options) =>
            createRunnerFactory(options, { host: (placement) => watched(placement, hosted) }),
        },
      );
      if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}\n${log}`);
      onTestFinished(() => result.daemon.stop());

      await vi.waitFor(async () => {
        const text = await readFile(answer, 'utf8').catch(() => {
          throw new Error(`no answer\n${log}`);
        });
        expect(JSON.parse(text)).toEqual([11, 22]);
      }, WAIT);
      expect(hosted.get('LINE1')?.placement).toBe('child_process');
      expect(hosted.get('LINE1')?.pid).toBeDefined();
      expect(hosted.get('LINE1')?.pid).not.toBe(process.pid);
    },
  );
});
