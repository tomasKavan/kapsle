/** `dut` of the rig platform: over a real `api-ws`, and over a stand-in for the program `ssh`. */
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';
import path from 'node:path';

import { ClientError, type Value } from '@kapsle/client';
import { fixtureTypes, type FixtureDevice } from '@kapsle/driver-kit/testing';
import { createKit, tail } from '@kapsle/module-sdk';
import { createDutSsh, type DutSsh } from '@kapsle/rig';
import { expect, onTestFinished, vi } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { createDutFileCopy } from '../harness/dut-file-copy.js';
import { createDut, type Dut, type DutDeps } from '../harness/dut.js';
import { startWsApi, type WsApi } from '../harness/ws-api.js';
import { runtimeDir, startDriver, type Answering } from '../harness/ws-driver.js';
import { freePort } from '../harness/ws.js';

const config = makeConfig({
  id: 'rig-dut',
  title: 'the DUT of a rig test',
  description: '`kapsle` over its WS API, the system over SSH (basics/03 §2.2, test-rig/02 §4)',
});

/** `expect.poll` gives up after 1 s; a reconnect may take longer. */
const SOON = { timeout: 10_000 };

const { device, method, reading, Values } = createKit('device');
/** A method without an argument, as `main:restartDaemon`. */
const scan = device('fixture.scan', { '@': method('mutates', Values.uint32()) });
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
function dutAt(port: number, deps: Partial<DutDeps> = {}): Dut {
  const all = { ssh: noSsh, apiDeadlineMs: 15_000, ...deps };
  const dut = createDut('MC.02', { host: '127.0.0.1', ws: port }, all);
  onTestFinished(() => {
    dut.close();
  });
  return dut;
}

interface KapsleSetup {
  readonly answering?: Answering;
  /** `limits` of the api. */
  readonly limits?: Readonly<Record<string, Value>>;
}

/**
 * The api of a DUT with the relay `d1:r1`, the digital input `d1:di`, and the methods `d1:cmd`, from
 * a text to a text, and `d1:scan`, without an argument.
 */
async function kapsle(ctx: E2eContext, { answering, limits }: KapsleSetup = {}) {
  const dir = await runtimeDir(ctx);
  let di: FixtureDevice<(typeof input)['fields']> | undefined;
  let cmd: FixtureDevice<(typeof fixtureTypes.cmd)['fields']> | undefined;
  let scanner: FixtureDevice<(typeof scan)['fields']> | undefined;
  const { r1, seen } = await startDriver(dir, answering, (driver) => {
    di = driver.bind(tail('di'), input, { '@': { value: false, counter: 0 } });
    cmd = driver.bind(tail('cmd'), fixtureTypes.cmd);
    scanner = driver.bind(tail('scan'), scan);
  });
  if (cmd === undefined || scanner === undefined) throw new Error('not bound');
  const port = await freePort();
  const listen = { host: '127.0.0.1', port };
  const start = (): Promise<WsApi> =>
    startWsApi({
      runtimeDir: dir,
      config: limits === undefined ? { listen } : { listen, limits },
    });
  const api = await start();
  const dut = dutAt(port);
  // `not-ready` until the api has read the driver's introspection
  await expect.poll(() => dut.get('d1:r1').catch(() => undefined), SOON).toBe(false);
  return {
    dut,
    port,
    r1,
    cmd,
    scanner,
    /** How many calls reached the driver. */
    callsSeen: () => seen.filter((req) => req.method === 'CALL').length,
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
  return {
    port,
    open: () => open.size,
    /** Ends every connection of now; a new one gets through. */
    cut: () => {
      for (const socket of open) socket.destroy();
    },
  };
}

const LOGINS = {
  'MC.02': { host: '192.0.2.2', ssh: 'root' },
  'MC.03': { host: '192.0.2.3', ssh: 'admin' },
} as const;

/**
 * The DUT behind `ssh`: programs in `PATH` that run the command on this machine. `ssh` takes the
 * login and the command as the real one does, `install` writes below `root` and not into `/`, and
 * `systemctl` only notes what it was asked. A file `refuse` makes every login fail, and a file
 * `broken` every start of the service. With a file `hang` a login never comes to its command.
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
      if [ -e '${at('hang')}' ]; then exec sleep 60; fi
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
    files: createDutFileCopy(LOGINS),
    /** The arguments of the last `ssh`. */
    sshArgs: async () => (await read('ssh-args')).trim().split('\n'),
    installArgs: () => read('install-args'),
    systemctlCalls: async () => (await read('systemctl-calls')).trim().split('\n'),
    config: () => readFile(path.join(root, 'etc/kapsle/config.yaml')),
    refuse: () => writeFile(at('refuse'), ''),
    hang: () => writeFile(at('hang'), ''),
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

  test('[33 §3.1] call gives the payload to the method, and its result back', async ({ ctx }) => {
    const { dut, cmd } = await kapsle(ctx);
    cmd.callResult('@', { ok: true, result: 'three gears' });

    await expect(dut.call('d1:cmd', 'from zero')).resolves.toBe('three gears');

    expect(cmd.calls).toEqual([{ field: '@', payload: 'from zero' }]);
  });

  test('[33 §3.1] call works without a payload', async ({ ctx }) => {
    const { dut, scanner } = await kapsle(ctx);
    scanner.callResult('@', { ok: true, result: 2 });

    await expect(dut.call('d1:scan')).resolves.toBe(2);

    expect(scanner.calls).toHaveLength(1);
  });

  test('[33 §3.1] a refused call rejects with a ClientError that says why', async ({ ctx }) => {
    const { dut, cmd } = await kapsle(ctx);
    const refusal = async (call: Promise<Value>): Promise<unknown> => {
      const error: unknown = await call.catch((reason: unknown) => reason);
      if (!(error instanceof ClientError)) throw new Error(`no ClientError: ${String(error)}`);
      return error.error;
    };

    expect(await refusal(dut.call('d1:nothing', 'x'))).toMatchObject({ kind: 'unknown-address' });
    expect(await refusal(dut.call('d1:cmd', 7))).toMatchObject({ kind: 'bad-payload' });
    expect(cmd.calls).toEqual([]);

    const refused = {
      kind: 'domain-error',
      domainErrorKind: 'refused',
      detail: 'the bus has no supply',
    } as const;
    cmd.callResult('@', { ok: false, ...refused });
    expect(await refusal(dut.call('d1:cmd', 'x'))).toMatchObject(refused);
  });

  test('[33 §3.1] a call whose connection ends before the answer is `connection-lost`, and is not sent again', async ({
    ctx,
  }) => {
    const { port, callsSeen } = await kapsle(ctx, {
      // the method never ends
      answering: (req, answer) => (req.method === 'CALL' ? new Promise(() => undefined) : answer),
    });
    const between = await hop(port);
    const dut = dutAt(between.port);

    const lost = expect(dut.call('d1:cmd', 'x')).rejects.toMatchObject({
      error: { kind: 'ws', code: 'connection-lost' },
    });
    await expect.poll(callsSeen, SOON).toBe(1);
    between.cut();

    await lost;
    // on the new connection; a call that is sent again would be before it
    await expect(dut.get('d1:r1')).resolves.toBe(false);
    expect(callsSeen()).toBe(1);
  });

  test('[33 §3.1] a call with a longer `timeoutMs` than the default gets its late answer', async ({
    ctx,
  }) => {
    let finish = (): void => undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { dut, cmd, callsSeen } = await kapsle(ctx, {
      answering: async (req, answer) => {
        if (req.method === 'CALL') await finished;
        return answer;
      },
      limits: { defaultTimeoutMs: 1_000 },
    });
    cmd.callResult('@', { ok: true, result: 'late' });
    // what the harness and `SystemClock` of the api measure with; the sockets go on
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'hrtime'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });

    const late = expect(dut.call('d1:cmd', 'x', 60_000)).resolves.toBe('late');
    await expect.poll(callsSeen).toBe(1);
    // beyond the default of the API and the 5 s the harness adds to it
    await vi.advanceTimersByTimeAsync(20_000);
    finish();

    await late;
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

  test.for([
    ['MC.02', 'root@192.0.2.2'],
    ['MC.03', 'admin@192.0.2.3'],
  ] as const)(
    '[test-rig/02 §4] a file arrives byte for byte, with the login of rig.yaml: %s',
    async ([name, login], { ctx }) => {
      const { ssh, files, sshArgs } = await fakeDutSystem(ctx);
      const dut = createDut(name, { host: LOGINS[name].host, ws: 8401 }, { ssh, files });
      const everyByte = Buffer.from(Array.from({ length: 1_024 }, (_, i) => i % 256));
      const from = path.join(ctx.dir, 'from.deb');
      // the shell of the DUT must take it as it is
      const to = path.join(ctx.dir, `it's $HOME (1).deb`);
      await writeFile(from, everyByte);
      await writeFile(to, 'an older and longer file'.repeat(1_000));

      await dut.copyFile(from, to);

      expect((await readFile(to)).equals(everyByte)).toBe(true);
      expect(await sshArgs()).toContain(login);
      expect(await sshArgs()).toContain('BatchMode=yes');
    },
  );

  test('[test-rig/02 §4] a file of 32 MB arrives whole', async ({ ctx }) => {
    const { ssh, files } = await fakeDutSystem(ctx);
    const bytes = randomBytes(32 * 1024 * 1024);
    const from = path.join(ctx.dir, 'from.deb');
    const to = path.join(ctx.dir, 'to.deb');
    await writeFile(from, bytes);

    await dutAt(1, { ssh, files }).copyFile(from, to);

    // not `toEqual`, which would print 32 MB
    expect((await readFile(to)).equals(bytes)).toBe(true);
  });

  test('[test-rig/02 §4] a file that is not on the host rejects with its path, without a login', async ({
    ctx,
  }) => {
    const { ssh, files, sshArgs } = await fakeDutSystem(ctx);
    const from = path.join(ctx.dir, 'none.deb');

    await expect(
      dutAt(1, { ssh, files }).copyFile(from, path.join(ctx.dir, 'to.deb')),
    ).rejects.toThrow(from);

    expect(await sshArgs()).toEqual(['']);
  });

  test('[test-rig/02 §4] a copy that fails rejects with the DUT and the reason', async ({
    ctx,
  }) => {
    const { ssh, files, refuse } = await fakeDutSystem(ctx);
    const dut = dutAt(1, { ssh, files });
    const from = path.join(ctx.dir, 'from.deb');
    await writeFile(from, 'x');

    await expect(dut.copyFile(from, path.join(ctx.dir, 'no-such-dir/to.deb'))).rejects.toThrow(
      /MC\.02.*(?:nonexistent|No such file)/s,
    );
    await refuse();
    await expect(dut.copyFile(from, path.join(ctx.dir, 'to.deb'))).rejects.toThrow(
      /MC\.02.*Connection refused/s,
    );
  });

  test('[test-rig/02 §4] a copy without an end before the deadline rejects, and the process is gone', async ({
    ctx,
  }) => {
    const { ssh, files, hang, isRunning } = await fakeDutSystem(ctx);
    const from = path.join(ctx.dir, 'from.deb');
    await writeFile(from, 'x');
    await hang();

    await expect(
      dutAt(1, { ssh, files }).copyFile(from, path.join(ctx.dir, 'to.deb'), 1_000),
    ).rejects.toThrow('MC.02');

    await expect.poll(isRunning).toBe(false);
  });
});
