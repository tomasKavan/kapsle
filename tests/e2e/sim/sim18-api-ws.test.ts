import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';

import { apiId, createKit, driverId, type Response } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import type { WsExtensionDescriptor } from '@kapsle/ws-kit';
import { expect } from 'vitest';
import { z } from 'zod';

import { e2e, makeConfig } from '../harness/define.js';
import { createWsApi, startWsApi } from '../harness/ws-api.js';
import { runtimeDir, startDriver } from '../harness/ws-driver.js';
import { frames, type Frames } from '../harness/ws-frames.js';
import { ask, grant, post, uploadedFiles } from '../harness/ws-upload.js';
import { certificate, freePort, http, openSession, upgradeStatus } from '../harness/ws.js';

const config = makeConfig({
  id: 'api-ws',
  title: 'the api `ws` as a module',
  description: 'api-ws over a real dispatcher, ws-kit and a fixture driver (33, 29 §3, §9)',
});

const { Values } = createKit('device');
const R1 = 'd1:r1';
const versioned = z.looseObject({ version: z.string() });

/** A loopback listener on a free port. */
async function loopback() {
  const port = await freePort();
  return { port, listen: { host: '127.0.0.1', port } };
}

/** Waits until the api has read the driver's introspection. */
async function ready(session: Frames): Promise<void> {
  await expect.poll(async () => (await session.ask('GET', R1)).at(-1)?.ok).toBe(true);
}

/** Resolves once `port` can be bound again. */
async function bindable(port: number): Promise<void> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  await new Promise((resolve) => server.close(resolve));
}

e2e(config, (test) => {
  test('[33 §2] the server hello has the api id and the version of api-ws', async ({ ctx }) => {
    const manifest = versioned.parse(
      JSON.parse(
        readFileSync(new URL('../../../packages/api-ws/package.json', import.meta.url), 'utf8'),
      ),
    );
    const dir = await runtimeDir(ctx);
    await startDriver(dir);
    const { port, listen } = await loopback();
    await startWsApi({ runtimeDir: dir, config: { listen } });

    const { hello } = await openSession(port);

    expect(hello).toMatchObject({
      type: 'hello',
      v: 1,
      apiId: 'ws',
      kapsleVersion: manifest.version,
    });
  });

  test('[33 §7] extensions from config run in list order', async ({ ctx }) => {
    const ran: string[] = [];
    const extension = (name: string): WsExtensionDescriptor<object> => ({
      meta: { label: { en: name } },
      config: Values.struct({}),
      create: () => ({
        onConnection: () => {
          ran.push(name);
          return Promise.resolve();
        },
      }),
    });
    const plugins = new FakePluginRegistry()
      .add('ws-extension', 'first', extension('first'))
      .add('ws-extension', 'second', extension('second'));
    const dir = await runtimeDir(ctx);
    await startDriver(dir);
    const { port, listen } = await loopback();
    await startWsApi({
      runtimeDir: dir,
      plugins,
      config: { listen, extensions: [{ use: 'second' }, { use: 'first' }] },
    });

    await openSession(port);

    expect(ran).toEqual(['second', 'first']);
  });

  test('[29 §9] without `listen` it listens on 8401', async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    await startDriver(dir);
    await startWsApi({ runtimeDir: dir });

    await expect(http({ port: 8401, path: '/health' })).resolves.toMatchObject({ status: 200 });
  });

  test('[29 §9] `listen` overrides host, port and TLS', async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    await startDriver(dir);
    const tls = await certificate(ctx.dir);
    const port = await freePort();
    await startWsApi({
      runtimeDir: dir,
      config: { listen: { host: '127.0.0.1', port, tls: { ...tls } } },
    });
    const ca = readFileSync(tls.certFile, 'utf8');

    await expect(http({ port, path: '/health', ca })).resolves.toMatchObject({ status: 200 });
    // the default, 0.0.0.0, would answer on this address too
    await expect(http({ host: '127.0.0.2', port, path: '/health', ca })).rejects.toThrow(
      'ECONNREFUSED',
    );
  });

  test('[29 §9] a taken port rejects start, naming the port', async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    await startDriver(dir);
    const { port, listen } = await loopback();
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(port, '127.0.0.1', resolve));
    try {
      const api = await createWsApi({ runtimeDir: dir, config: { listen } });

      await expect(api.start()).rejects.toThrow(String(port));
    } finally {
      await new Promise((resolve) => taken.close(resolve));
    }
  });

  test('[29 §3] drain: no new client, a request in flight is answered; stop closes and frees the port', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    let release: (() => void) | undefined;
    await startDriver(dir, (req, answer) => {
      if (req.method !== 'SET') return answer;
      return new Promise<Response>((resolve) => {
        release = () => {
          resolve(answer);
        };
      });
    });
    const { port, listen } = await loopback();
    const api = await startWsApi({ runtimeDir: dir, config: { listen } });
    const session = await openSession(port);
    const out = frames(session);
    await ready(out);
    session.send({ id: 'held', address: R1, method: 'SET', payload: true });
    await expect.poll(() => release).toBeDefined();

    const drain = api.drain();

    await expect(upgradeStatus(`ws://127.0.0.1:${String(port)}/ws`)).rejects.toThrow(
      'ECONNREFUSED',
    );
    release?.();
    await expect(out.next()).resolves.toMatchObject({ re: 'held', ok: true });
    await drain;
    await api.stop();
    await expect(session.closed).resolves.toBe(1001);
    await bindable(port);
  });

  test('[33 §9] a file lands under <ctx.stateDir>/tmp/uploads/<apiId>/', async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    await startDriver(dir);
    const { port, listen } = await loopback();
    await startWsApi({ runtimeDir: dir, stateDir: ctx.dir, config: { listen } });
    const bytes = Buffer.from('tgz');
    const { ref } = await grant(await openSession(port), bytes.length);

    await expect(post(port, ref, bytes)).resolves.toMatchObject({ status: 200 });

    const uploads = path.join(ctx.dir, 'tmp', 'uploads');
    await expect(uploadedFiles(uploads, apiId('ws'))).resolves.toEqual([bytes]);
  });

  test('[33 §1] `drivers:` decides what is relayed; kv never', async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    await startDriver(dir);
    const { port, listen } = await loopback();
    await startWsApi({
      runtimeDir: dir,
      links: [driverId('d1'), driverId('kv')],
      config: { listen },
    });
    const session = await openSession(port);
    await ready(frames(session));
    const unknown = { ok: false, error: { kind: 'unknown-address' } };

    await expect(ask(session, '$links', undefined, 'GET')).resolves.toMatchObject({
      ok: true,
      body: [{ driver: 'd1', up: true }],
    });
    await expect(ask(session, 'kv:a', undefined, 'GET')).resolves.toMatchObject(unknown);
    await expect(ask(session, 'd2:r1', undefined, 'GET')).resolves.toMatchObject(unknown);
  });
});
