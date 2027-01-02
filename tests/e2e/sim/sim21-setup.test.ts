import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createClient } from '@kapsle/client';
import { startDaemon, type DaemonStart } from '@kapsle/main';
import { expect, onTestFinished, vi } from 'vitest';

import { BOOTSTRAP_PORT, takeBootstrapPort } from '../harness/bootstrap-port.js';
import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { frames, type Frame, type Frames } from '../harness/ws-frames.js';
import { client, freePort, http } from '../harness/ws.js';

const config = makeConfig({
  id: 'setup',
  title: 'the setup of the first ws api',
  description: 'the daemon with the built-in packages, set up over plain HTTP (03 §6, §8)',
});

const PACKAGES = fileURLToPath(new URL('../../../packages/', import.meta.url));
const BUILT_IN = [
  'module-sdk',
  'driver-kit',
  'ws-kit',
  'driver-kv-store',
  'driver-main',
  'driver-system',
  'api-bootstrap',
  'api-ws',
  'ui',
];
/** Starting threads and building the listeners takes real time. */
const TIMEOUT = { timeout: 60_000 };
const WAIT = { timeout: 20_000, interval: 50 };

const bootstrapUrl = (port: number, at = '/'): string => `http://127.0.0.1:${String(port)}${at}`;

/** `GET /` of bootstrap, redirects not followed. */
const get = (port: number): Promise<Response> => fetch(bootstrapUrl(port), { redirect: 'manual' });

/**
 * The page is served while the link of `bootstrap` to `main` may still connect (05 §11), and a
 * call on it is then 503 (29 §8). Such a POST is sent again.
 */
const post = (port: number, body: unknown): Promise<Response> =>
  vi.waitFor(async () => {
    const response = await fetch(bootstrapUrl(port, '/setup'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(response.status).not.toBe(503);
    return response;
  }, WAIT);

/** The answer of `GET /` once it has `status`; before that the daemon is not ready. */
const answered = (port: number, status: number): Promise<Response> =>
  vi.waitFor(async () => {
    const response = await get(port);
    expect(response.status).toBe(status);
    return response;
  }, WAIT);

interface Bootstrap {
  readonly enabled: 'auto' | 'always';
  readonly listen: { readonly port?: number };
}

/**
 * Starts a daemon in dynamic mode with `system` as its one driver. One that did start is stopped
 * after the test.
 */
async function tryStart(
  ctx: E2eContext,
  bootstrap: Bootstrap,
  apis: Readonly<Record<string, unknown>>,
): Promise<{ readonly result: DaemonStart; readonly log: string }> {
  const builtInRoot = path.join(ctx.dir, 'node_modules');
  await mkdir(path.join(builtInRoot, '@kapsle'), { recursive: true });
  for (const name of BUILT_IN) {
    await symlink(path.join(PACKAGES, name), path.join(builtInRoot, '@kapsle', name));
  }
  const configDir = path.join(ctx.env.KAPSLE_HOME, 'config');
  const stateDir = path.join(ctx.env.KAPSLE_HOME, 'state');
  await mkdir(configDir);
  await mkdir(stateDir);
  await writeFile(
    path.join(configDir, 'config.yaml'),
    JSON.stringify({
      main: { dynamicConfig: true, bootstrap },
      drivers: { sys: { type: 'system' } },
      apis,
    }),
  );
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
    },
  );
  if (result.ok) onTestFinished(() => result.daemon.stop());
  return { result, log };
}

/** As {@link tryStart}, for a daemon that has to start. */
async function start(
  ctx: E2eContext,
  bootstrap: Bootstrap,
  apis: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  const { result, log } = await tryStart(ctx, bootstrap, apis);
  if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}\n${log}`);
}

/** A static `ws` api that sees `main`. */
const wsSeeingMain = (port: number, extension = 'public') => ({
  ws: {
    type: 'ws',
    drivers: ['*', 'main'],
    listen: { host: '127.0.0.1', port },
    mdns: false,
    extensions: [{ use: extension }],
  },
});

/** Connects as a web page of `origin` does. Resolves with the server hello. */
async function openFrom(
  port: number,
  origin: string,
): Promise<{ readonly hello: unknown; readonly session: Frames }> {
  const connection = client(`ws://127.0.0.1:${String(port)}/ws`, { origin });
  await connection.opened;
  connection.send({ type: 'hello', v: 1 });
  for (;;) {
    const message = await connection.messages.next();
    // `inspector` sends a message of its own before the hello (34 §3)
    if (isHello(message)) return { hello: message, session: frames(connection) };
  }
}

const isHello = (message: unknown): boolean =>
  typeof message === 'object' && message !== null && 'type' in message && message.type === 'hello';

/** The answer to a read of `sys:info`, once the api knows the driver. */
const systemInfo = (session: Frames): Promise<Frame | undefined> =>
  vi.waitFor(async () => {
    const answer = (await session.ask('GET', 'sys:info')).at(-1);
    expect(answer?.ok).toBe(true);
    return answer;
  }, WAIT);

const SERVER_HELLO = { type: 'hello', v: 1, apiId: 'ws' };

e2e(config, (test) => {
  test(
    '[03 §8] `always`: GET / is 302 to the ws api once one sees `main`',
    TIMEOUT,
    async ({ ctx }) => {
      const port = await freePort();
      const wsPort = await freePort();

      await start(ctx, { enabled: 'always', listen: { port } }, wsSeeingMain(wsPort));

      const response = await answered(port, 302);
      expect(response.headers.get('location')).toBe(`http://127.0.0.1:${String(wsPort)}/`);
    },
  );

  test(
    '[33 §7.1] a static ws api with only `inspector`: the daemon does not start and names `extensions`',
    TIMEOUT,
    async ({ ctx }) => {
      const port = await freePort();
      const wsPort = await freePort();

      const { result } = await tryStart(
        ctx,
        { enabled: 'always', listen: { port } },
        wsSeeingMain(wsPort, 'inspector'),
      );

      expect(result).toMatchObject({
        ok: false,
        kind: 'config',
        issues: [{ path: ['apis', 'ws', 'extensions'], code: 'rule' }],
      });
    },
  );

  test(
    '[33 §13] with `public` and no `publicUrl` a page from elsewhere gets its hello and an answer',
    TIMEOUT,
    async ({ ctx }) => {
      const port = await freePort();
      const wsPort = await freePort();
      await start(ctx, { enabled: 'always', listen: { port } }, wsSeeingMain(wsPort));

      const { hello, session } = await openFrom(wsPort, 'http://other.example');

      expect(hello).toMatchObject(SERVER_HELLO);
      expect(await systemInfo(session)).toMatchObject({ ok: true });
    },
  );

  test(
    '[03 §6.3] after POST /setup with the port only, a page of the address it used gets its hello and an answer',
    TIMEOUT,
    async ({ ctx }) => {
      const port = await freePort();
      const wsPort = await freePort();
      await start(ctx, { enabled: 'always', listen: { port } });
      await answered(port, 200);

      const response = await post(port, { port: wsPort });

      expect(response.status).toBe(201);
      // the api starts after the 201
      await vi.waitFor(() => http({ port: wsPort, path: '/health' }), WAIT);
      const { hello, session } = await openFrom(wsPort, `http://127.0.0.1:${String(wsPort)}`);
      expect(hello).toMatchObject(SERVER_HELLO);
      expect(await systemInfo(session)).toMatchObject({ ok: true });
    },
  );

  test(
    '[03 §8] POST /setup is 409 `ws-exists` when a ws api sees `main`',
    TIMEOUT,
    async ({ ctx }) => {
      const port = await freePort();
      const wsPort = await freePort();
      await start(ctx, { enabled: 'always', listen: { port } }, wsSeeingMain(wsPort));
      await answered(port, 302);

      const response = await post(port, { port: await freePort() });

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: 'ws-exists' });
    },
  );

  test('[03 §8] POST /setup is 422 with the issues', TIMEOUT, async ({ ctx }) => {
    const port = await freePort();
    await start(ctx, { enabled: 'always', listen: { port } });
    await answered(port, 200);

    // no port is this high
    const response = await post(port, { port: 70_000 });

    expect(response.status).toBe(422);
    const ofPort: unknown = expect.objectContaining({ path: ['apis', 'ws', 'listen', 'port'] });
    const issues: unknown = expect.arrayContaining([ofPort]);
    expect(await response.json()).toMatchObject({ issues });
  });

  test('[03 §8] POST /setup is 201 with the url', TIMEOUT, async ({ ctx }) => {
    const port = await freePort();
    const wsPort = await freePort();
    await start(ctx, { enabled: 'always', listen: { port } });
    await answered(port, 200);

    const response = await post(port, { host: '127.0.0.1', port: wsPort });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ url: `http://127.0.0.1:${String(wsPort)}/` });
    // and `always` stays open, now with the redirect
    await answered(port, 302);
  });

  test(
    '[03 §6.3] after POST /setup the new api answers `/` with 302 to `/ui/`, and there the SPA',
    TIMEOUT,
    async ({ ctx }) => {
      const port = await freePort();
      const wsPort = await freePort();
      await start(ctx, { enabled: 'always', listen: { port } });
      await answered(port, 200);

      const response = await post(port, { host: '127.0.0.1', port: wsPort });

      expect(response.status).toBe(201);
      // the api starts after the 201
      const root = await vi.waitFor(() => http({ port: wsPort, path: '/' }), WAIT);
      expect(root.status).toBe(302);
      expect(root.headers.location).toBe('/ui/');
      const page = await http({ port: wsPort, path: '/ui/' });
      expect(page.status).toBe(200);
      expect(page.headers['content-type']).toMatch(/^text\/html\b/);
      expect(page.body).toContain('<div id="app">');
    },
  );

  test(
    '[03 §6.3] no ws api in the config: POST /setup on 8088 creates it, a `system` value is read',
    TIMEOUT,
    async ({ ctx }) => {
      const wsPort = await freePort();
      await takeBootstrapPort();
      await start(ctx, { enabled: 'auto', listen: {} });
      await answered(BOOTSTRAP_PORT, 200);

      const response = await post(BOOTSTRAP_PORT, { port: wsPort });

      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({ url: `http://127.0.0.1:${String(wsPort)}/` });
      const client = createClient({ url: `ws://127.0.0.1:${String(wsPort)}/ws` });
      onTestFinished(() => {
        client.close();
      });
      // the api starts after the 201
      const text: unknown = expect.any(String);
      await vi.waitFor(async () => {
        await expect(client.get('sys:info')).resolves.toMatchObject({
          hostname: text,
          kapsleVersion: text,
        });
      }, WAIT);
    },
  );

  test(
    '[03 §6.2] `auto`: after that setup the listener on 8088 closes',
    TIMEOUT,
    async ({ ctx }) => {
      await takeBootstrapPort();
      await start(ctx, { enabled: 'auto', listen: {} });
      await answered(BOOTSTRAP_PORT, 200);

      const response = await post(BOOTSTRAP_PORT, { port: await freePort() });

      expect(response.status).toBe(201);
      await vi.waitFor(async () => {
        await expect(get(BOOTSTRAP_PORT)).rejects.toThrow('fetch failed');
      }, WAIT);
    },
  );
});
