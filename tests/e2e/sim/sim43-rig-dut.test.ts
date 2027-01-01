/** `dut` of the rig platform: over a real `api-ws`, and over a stand-in for the program `ssh`. */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';
import path from 'node:path';

import { ClientError } from '@kapsle/client';
import { fixtureTypes, type FixtureDevice } from '@kapsle/driver-kit/testing';
import { createKit, tail } from '@kapsle/module-sdk';
import type { DutSsh } from '@kapsle/rig';
import { expect, onTestFinished, vi } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { createDutSsh } from '../harness/dut-ssh.js';
import { createDut, type Dut } from '../harness/dut.js';
import { startWsApi, type WsApi } from '../harness/ws-api.js';
import { runtimeDir, startDriver } from '../harness/ws-driver.js';
import { freePort } from '../harness/ws.js';

const config = makeConfig({
  id: 'rig-dut',
  title: 'the DUT of a rig test',
  description: '`kapsle` over its WS API, the system over SSH (basics/03 §2.2, test-rig/02 §4)',
});

/** `expect.poll` gives up after 1 s; a reconnect may take longer. */
const SOON = { timeout: 10_000 };

const { device, reading, Values } = createKit('device');
/** The value of a digital input has a counter beside it (kapsle/12 §11.1). */
const input = device('fixture.input', {
  '@': reading(Values.struct({ value: Values.bool(), counter: Values.uint32() }), {
    subscribe: true,
  }),
});

const noSsh: DutSsh = {
  run: () => Promise.reject(new Error('this case needs no SSH')),
};

/** A DUT at this port of the test machine, closed at the end of the test. */
function dutAt(port: number, deps: { ssh?: DutSsh; apiDeadlineMs?: number } = {}): Dut {
  const { ssh = noSsh, apiDeadlineMs = 15_000 } = deps;
  const dut = createDut('MC.02', { host: '127.0.0.1', ws: port }, { ssh, apiDeadlineMs });
  onTestFinished(() => {
    dut.close();
  });
  return dut;
}

/** The api of a DUT with the relay `d1:r1` and the digital input `d1:di`. */
async function kapsle(ctx: E2eContext) {
  const dir = await runtimeDir(ctx);
  let di: FixtureDevice<(typeof input)['fields']> | undefined;
  const { r1 } = await startDriver(dir, undefined, (driver) => {
    di = driver.bind(tail('di'), input, { '@': { value: false, counter: 0 } });
  });
  const port = await freePort();
  const start = (): Promise<WsApi> =>
    startWsApi({ runtimeDir: dir, config: { listen: { host: '127.0.0.1', port } } });
  const api = await start();
  const dut = dutAt(port);
  // `not-ready` until the api has read the driver's introspection
  await expect.poll(() => dut.get('d1:r1').catch(() => undefined), SOON).toBe(false);
  return {
    dut,
    port,
    r1,
    setInput: (value: boolean, counter: number) => di?.set('@', { value, counter }),
    /** The API goes away and comes back at the same port. */
    restart: async () => {
      await api.stop();
      await start();
    },
  };
}

/** A TCP hop in front of `target` that knows how many connections are open. */
async function hop(target: number) {
  const open = new Set<Socket>();
  const server = createServer((near) => {
    open.add(near);
    const far = connect(target, '127.0.0.1');
    near.pipe(far).pipe(near);
    for (const socket of [near, far]) socket.on('error', () => undefined);
    near.once('close', () => {
      open.delete(near);
      far.destroy();
    });
    far.once('close', () => near.destroy());
  });
  const port = await freePort();
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  onTestFinished(async () => {
    for (const socket of open) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return { port, open: () => open.size };
}

const LOGINS = {
  'MC.02': { host: '192.0.2.2', ssh: 'root' },
  'MC.03': { host: '192.0.2.3', ssh: 'admin' },
} as const;

/**
 * The DUT behind `ssh`: programs in `PATH` that run the command on this machine. `ssh` takes the
 * login and the command as the real one does, `install` writes below `root` and not into `/`, and
 * `systemctl` only notes what it was asked. A file `refuse` makes every login fail, and a file
 * `broken` every start of the service.
 */
async function fakeDutSystem(ctx: E2eContext) {
  const bin = path.join(ctx.dir, 'bin');
  const root = path.join(ctx.dir, 'root');
  await mkdir(bin);
  await mkdir(path.join(root, 'etc/kapsle'), { recursive: true });
  const at = (name: string): string => path.join(ctx.dir, name);
  const programs = {
    ssh: `
      printf '%s\\n' "$@" > '${at('ssh-args')}'
      if [ -e '${at('refuse')}' ]; then echo 'Connection refused' >&2; exit 255; fi
      for command; do :; done
      echo $$ > '${at('pid')}'
      exec /bin/sh -c "$command"`,
    install: `
      echo "$*" > '${at('install-args')}'
      for target; do :; done
      exec cat > '${root}'"$target"`,
    systemctl: `
      echo "$*" >> '${at('systemctl-calls')}'
      case "$1" in restart|start) [ ! -e '${at('broken')}' ] || { echo 'Job failed' >&2; exit 1; } ;; esac`,
  };
  for (const [name, script] of Object.entries(programs)) {
    await writeFile(path.join(bin, name), `#!/bin/sh${script}\n`);
    await chmod(path.join(bin, name), 0o755);
  }
  // eslint-disable-next-line no-restricted-syntax -- the stand-ins come before the real programs
  vi.stubEnv('PATH', `${bin}:${process.env['PATH'] ?? ''}`);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });

  const read = (name: string): Promise<string> => readFile(at(name), 'utf8').catch(() => '');
  return {
    ssh: createDutSsh(LOGINS),
    /** The arguments of the last `ssh`. */
    sshArgs: async () => (await read('ssh-args')).trim().split('\n'),
    installArgs: () => read('install-args'),
    systemctlCalls: async () => (await read('systemctl-calls')).trim().split('\n'),
    config: () => readFile(path.join(root, 'etc/kapsle/config.yaml')),
    refuse: () => writeFile(at('refuse'), ''),
    breakService: () => writeFile(at('broken'), ''),
    /** The process of the last login is still there. */
    isRunning: async () => {
      const pid = Number(await read('pid'));
      expect(pid).toBeGreaterThan(1);
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
  };
}

e2e(config, (test) => {
  test('[basics/03 §2.2] get gives the value of the API', async ({ ctx }) => {
    const { dut, r1, setInput } = await kapsle(ctx);

    r1.set('@', true);
    setInput(true, 7);

    await expect.poll(() => dut.get('d1:r1')).toBe(true);
    await expect.poll(() => dut.get('d1:di')).toMatchObject({ value: true, counter: 7 });
  });

  test('[basics/03 §2.2] set switches the output', async ({ ctx }) => {
    const { dut, r1 } = await kapsle(ctx);

    await dut.set('d1:r1', true);

    expect(r1.sets).toEqual([{ field: '@', value: true }]);
    expect(await dut.get('d1:r1')).toBe(true);
  });

  test('[basics/03 §2.2] what the API refuses rejects with a ClientError', async ({ ctx }) => {
    const { dut } = await kapsle(ctx);

    for (const refused of [
      () => dut.set('d1:nothing', true),
      () => dut.set('d1:di', true),
      () => dut.get('d1:nothing'),
      () => dut.subscribe('d1:nothing'),
    ]) {
      await expect(refused()).rejects.toBeInstanceOf(ClientError);
    }
  });

  test('[basics/03 §2.2] subscribe has the current value at once; a change arrives in last()', async ({
    ctx,
  }) => {
    const { dut, setInput } = await kapsle(ctx);
    setInput(false, 3);
    await expect.poll(() => dut.get('d1:di')).toMatchObject({ counter: 3 });

    const events = await dut.subscribe('d1:di');

    expect(events.last()).toMatchObject({ value: false, counter: 3 });
    setInput(true, 4);
    await expect.poll(() => events.last()).toMatchObject({ value: true, counter: 4 });
  });

  test('[basics/03 §2.2] two subscriptions do not mix', async ({ ctx }) => {
    const { dut, setInput } = await kapsle(ctx);
    const relay = await dut.subscribe('d1:r1');
    const digital = await dut.subscribe('d1:di');

    setInput(true, 1);

    await expect.poll(() => digital.last()).toMatchObject({ value: true });
    expect(relay.last()).toBe(false);
  });

  test('[basics/03 §2.2] get, set and a subscription go on after a restart of the API', async ({
    ctx,
  }) => {
    const { dut, r1, restart } = await kapsle(ctx);
    const events = await dut.subscribe('d1:r1');

    await restart();

    // `not-ready` until the new api has read the driver's introspection
    await expect.poll(() => dut.get('d1:r1').catch(() => undefined), SOON).toBe(false);
    r1.set('@', true);
    await expect.poll(() => events.last(), SOON).toBe(true);
    await dut.set('d1:r1', false);
    await expect.poll(() => events.last(), SOON).toBe(false);
  });

  test('[basics/03 §2.2] close ends the connection for good', async ({ ctx }) => {
    const { port } = await kapsle(ctx);
    const between = await hop(port);
    const dut = dutAt(between.port);
    await dut.get('d1:r1');
    expect(between.open()).toBe(1);

    dut.close();

    await expect.poll(() => between.open()).toBe(0);
    await expect(dut.get('d1:r1')).rejects.toThrow();
    expect(between.open()).toBe(0);
  });

  test('[test-rig/02 §4] a DUT without an API: a call rejects at the deadline', async () => {
    const dut = dutAt(await freePort(), { apiDeadlineMs: 300 });

    await expect(dut.get('d1:r1')).rejects.toThrow('127.0.0.1');
  });
});

e2e({ ...config, title: 'the system of the DUT over SSH' }, (test) => {
  test.for([
    ['MC.02', 'root@192.0.2.2'],
    ['MC.03', 'admin@192.0.2.3'],
  ] as const)(
    '[test-rig/02 §4] a command runs with the login of rig.yaml: %s',
    async ([name, login], { ctx }) => {
      const { ssh, sshArgs } = await fakeDutSystem(ctx);
      const dut = createDut(name, { host: LOGINS[name].host, ws: 8401 }, { ssh });

      const result = await dut.run(`printf '%s|' "a  b" '$HOME'`);

      expect(result).toEqual({ ok: true, stdout: 'a  b|$HOME|' });
      expect(await sshArgs()).toContain(login);
      // without it a missing key would ask for a password, and wait
      expect(await sshArgs()).toContain('BatchMode=yes');
    },
  );

  test('[test-rig/02 §4] a command that fails gives its code and its output', async ({ ctx }) => {
    const { ssh } = await fakeDutSystem(ctx);

    await expect(dutAt(1, { ssh }).run('echo out; echo err >&2; exit 3')).resolves.toEqual({
      ok: false,
      kind: 'failed',
      code: 3,
      stdout: 'out\n',
      stderr: 'err\n',
    });
  });

  test('[test-rig/02 §4] no login is `unreachable`', async ({ ctx }) => {
    const { ssh, refuse } = await fakeDutSystem(ctx);
    await refuse();

    await expect(dutAt(1, { ssh }).run('true')).resolves.toMatchObject({
      ok: false,
      kind: 'unreachable',
    });
  });

  test('[test-rig/02 §4] no end before the deadline is `timeout`, and the process is gone', async ({
    ctx,
  }) => {
    const { ssh, isRunning } = await fakeDutSystem(ctx);

    await expect(dutAt(1, { ssh }).run('exec sleep 60', 1_000)).resolves.toMatchObject({
      ok: false,
      kind: 'timeout',
    });

    await expect.poll(isRunning).toBe(false);
  });

  test('[test-rig/02 §4] the configuration arrives byte for byte', async ({ ctx }) => {
    const { ssh, config: written, installArgs } = await fakeDutSystem(ctx);
    const text = `main:\r\n  name: "it's $HOME \`id\` \\n %s"\n\n  note: 'žluťoučký' # ! &\n\ttab\n`;

    await dutAt(1, { ssh }).writeConfig(text);

    expect(await written()).toEqual(Buffer.from(text, 'utf8'));
    // the daemon reads it by its group (basics/01 §3.5)
    expect(await installArgs()).toMatch(/^(?=.*-o root)(?=.*-g kapsle)(?=.*-m 0?640)/);
  });

  test('[test-rig/02 §4] a configuration that cannot be written rejects', async ({ ctx }) => {
    const { ssh, refuse } = await fakeDutSystem(ctx);
    await refuse();

    await expect(dutAt(1, { ssh }).writeConfig('main: {}\n')).rejects.toThrow('MC.02');
  });

  test('[test-rig/02 §4] restart resolves only when the WS API answers', async ({ ctx }) => {
    const { ssh, systemctlCalls } = await fakeDutSystem(ctx);
    const dir = await runtimeDir(ctx);
    await startDriver(dir, undefined, (driver) => {
      driver.bind(tail('in'), fixtureTypes.di, { '@': true });
    });
    const port = await freePort();
    const dut = dutAt(port, { ssh });
    const answered = vi.fn();

    const restart = dut.restart().then(answered);
    await expect.poll(systemctlCalls).toContain('restart kapsle');
    // several tries of the connection, all refused
    await expect(dutAt(port, { apiDeadlineMs: 700 }).get('d1:in')).rejects.toThrow();
    expect(answered).not.toHaveBeenCalled();
    await startWsApi({ runtimeDir: dir, config: { listen: { host: '127.0.0.1', port } } });

    await restart;
    await expect.poll(() => dut.get('d1:in').catch(() => undefined), SOON).toBe(true);
  });

  test('[test-rig/02 §4] restart rejects when the service does not start', async ({ ctx }) => {
    const { ssh, breakService } = await fakeDutSystem(ctx);
    await breakService();

    await expect(dutAt(1, { ssh }).restart()).rejects.toThrow('Job failed');
  });

  test('[test-rig/02 §4] restart rejects when the API does not answer', async ({ ctx }) => {
    const { ssh } = await fakeDutSystem(ctx);
    const dut = dutAt(await freePort(), { ssh, apiDeadlineMs: 300 });

    await expect(dut.restart()).rejects.toThrow('127.0.0.1');
  });
});
