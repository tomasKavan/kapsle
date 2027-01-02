import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createClient, type KapsleClient } from '@kapsle/client';
import { expect, onTestFinished, vi } from 'vitest';
import { z } from 'zod';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { installKapsle, runKapsle, type KapsleProcess } from '../harness/kapsle-process.js';
import { pack, startRegistry } from '../harness/npm-registry.js';
import { freePort } from '../harness/ws.js';
import { post } from '../harness/ws-upload.js';

const config = makeConfig({
  id: 'packages',
  title: 'packages of a running daemon',
  description:
    'the built `kapsle run` as a process with the real npm: a package is installed and rolled ' +
    'back over the WS API, each activated by a restart (03 §2.5, 04 §9.4)',
});

/** Built-in packages a daemon needs beside what `kapsle` imports. */
const BUILT_INS = ['@kapsle/driver-kv-store', '@kapsle/driver-main', '@kapsle/api-ws'];
/** Each case starts the daemon several times and runs npm. */
const TIMEOUT = { timeout: 120_000 };
const WAIT = { timeout: 20_000, interval: 50 };
/** For a call that runs npm. */
const NPM = { timeoutMs: 60_000 };

/** In the registry. */
const BASE = '@base/kapsle-base';
/** Only a `.tgz`. */
const UPLOADED = '@up/kapsle-up';

const reading = z.object({
  pending: z.boolean(),
  hasPrevious: z.boolean(),
  list: z.array(
    z.object({
      name: z.string(),
      source: z.string(),
      status: z.string(),
      pending: z.string().optional(),
    }),
  ),
});
const granted = z.object({ ref: z.string() });

/** A package with the driver `<namespace>.one`, which no entry uses. */
const plugin = (name: string, namespace: string) => {
  const manifest = {
    name,
    version: '1.0.0',
    type: 'module',
    kapsle: {
      manifest: 2,
      namespaces: [namespace],
      contributes: [{ kind: 'driver', id: `${namespace}.one`, path: './index.js' }],
    },
  };
  return {
    manifest,
    files: { 'package.json': JSON.stringify(manifest), 'index.js': 'export default () => ({});\n' },
  };
};

/** The user packages as `[status, pending]` by name. */
async function userPackages(client: KapsleClient) {
  const { list, ...rest } = reading.parse(await client.get('main:packages'));
  const users = list.filter(({ source }) => source === 'user');
  return {
    ...rest,
    users: Object.fromEntries(users.map(({ name, status, pending }) => [name, [status, pending]])),
  };
}

interface Started {
  readonly client: KapsleClient;
  /** `restartDaemon`, and the next start. */
  restart(): Promise<Started>;
}

/** A daemon whose WS API sees `main`, with a registry that has `BASE`. */
async function world(ctx: E2eContext) {
  const registry = await startRegistry(ctx.dir);
  const base = plugin(BASE, 'base');
  await registry.publish(base.manifest, undefined, base.files);
  const installed = await installKapsle(ctx.dir, BUILT_INS);
  const port = await freePort();
  const home = ctx.env.KAPSLE_HOME;
  await mkdir(path.join(home, 'config'));
  await mkdir(path.join(home, 'state'));
  await writeFile(
    path.join(home, 'config', 'config.yaml'),
    JSON.stringify({
      main: { plugins: { registry: registry.url } },
      apis: {
        ws: {
          type: 'ws',
          drivers: ['main'],
          listen: { host: '127.0.0.1', port },
          mdns: false,
          extensions: [{ use: 'public' }],
        },
      },
    }),
  );

  /** Starts the daemon, as systemd does after an exit. */
  async function start(): Promise<Started> {
    const daemon: KapsleProcess = runKapsle(ctx, installed);
    const client = createClient({ url: `ws://127.0.0.1:${String(port)}/ws` });
    onTestFinished(() => {
      client.close();
    });
    await vi.waitFor(async () => {
      expect(daemon.child.exitCode, daemon.output()).toBeNull();
      await expect(client.get('main:packages'), daemon.output()).resolves.toBeDefined();
    }, WAIT);

    const restart = async (): Promise<Started> => {
      await client.call('main:restartDaemon');
      await expect(daemon.exit, daemon.output()).resolves.toBe(0);
      client.close();
      return start();
    };
    return { client, restart };
  }

  /** Uploads a package as a `.tgz`; the ref of its bytes. */
  async function upload(client: KapsleClient): Promise<string> {
    const { manifest, files } = plugin(UPLOADED, 'up');
    const file = path.join(ctx.dir, 'up.tgz');
    await pack(ctx.dir, manifest, file, files);
    const bytes = await readFile(file);
    const { ref } = granted.parse(await client.call('$upload', { maxBytes: bytes.length }));
    expect((await post(port, ref, bytes)).status).toBe(200);
    return ref;
  }

  return { start, upload };
}

/** A daemon that runs `BASE`, with `UPLOADED` staged on top of it. */
async function withUploadStaged(ctx: E2eContext) {
  const { start, upload } = await world(ctx);
  const first = await start();
  await first.client.call('main:installPackage', { source: { npm: { name: BASE } } }, NPM);
  const second = await first.restart();
  expect(await userPackages(second.client)).toEqual({
    pending: false,
    hasPrevious: false,
    users: { [BASE]: ['active', undefined] },
  });

  const source = { tarball: { $upload: await upload(second.client) } };
  await expect(second.client.call('main:installPackage', { source }, NPM)).resolves.toMatchObject({
    name: UPLOADED,
    version: '1.0.0',
    status: 'active',
  });
  return second;
}

e2e(config, (test) => {
  test(
    '[04 §9.4] a `.tgz` installed over the WS API is `active` after `restartDaemon` and a new start',
    TIMEOUT,
    async ({ ctx }) => {
      const daemon = await withUploadStaged(ctx);
      const staged = await userPackages(daemon.client);
      expect(staged.pending).toBe(true);
      expect(staged.users).toMatchObject({
        [BASE]: ['active', undefined],
        [UPLOADED]: [expect.any(String), 'install'],
      });

      const { client } = await daemon.restart();

      expect(await userPackages(client)).toEqual({
        pending: false,
        hasPrevious: true,
        users: { [BASE]: ['active', undefined], [UPLOADED]: ['active', undefined] },
      });
    },
  );

  test(
    '[04 §9.2] `rollbackPackages` and one more restart remove it, the first package stays',
    TIMEOUT,
    async ({ ctx }) => {
      const daemon = await (await withUploadStaged(ctx)).restart();

      await expect(daemon.client.call('main:rollbackPackages')).resolves.toEqual({
        changes: [{ name: UPLOADED, from: '1.0.0' }],
        usedBy: [],
      });
      expect((await userPackages(daemon.client)).users).toEqual({
        [BASE]: ['active', undefined],
        [UPLOADED]: ['active', 'remove'],
      });
      const { client } = await daemon.restart();

      const after = await userPackages(client);
      expect(after.pending).toBe(false);
      expect(after.users).toEqual({ [BASE]: ['active', undefined] });
    },
  );
});
