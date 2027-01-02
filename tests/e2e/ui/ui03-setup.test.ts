import { readFile } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';

import type { Page } from 'playwright';
import { expect, onTestFinished, vi } from 'vitest';
import { z } from 'zod';

import { makeConfig } from '../harness/define.js';
import { platform, uiE2e } from '../harness/platform-ui.js';
import { certificate, freePort, http } from '../harness/ws.js';

const config = makeConfig({
  id: 'ui-setup',
  title: 'the setup page opens the Inspector',
  description: 'A node without a ws api: the form is sent, the browser ends in the new api',
});

const HOST = '127.0.0.1';
/**
 * Our own choice: the design does not say how long the page waits for the new api. Longer than the
 * 30 s after which the SPA takes an api for unreachable (03 §7).
 */
const LANDING = { timeout: 45_000 };
const TIMEOUT = { timeout: 90_000 };
const API_START = { timeout: 20_000, interval: 50 };

interface Form {
  readonly port: number;
  readonly publicUrl?: string;
  readonly tls?: { readonly certFile: string; readonly keyFile: string };
}

/** Opens the setup page, fills in the form and sends it. */
async function sendForm(page: Page, { port, publicUrl, tls }: Form): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Listen host').fill(HOST);
  await page.getByLabel('Listen port').fill(String(port));
  if (publicUrl !== undefined) await page.getByLabel('Public URL').fill(publicUrl);
  if (tls !== undefined) {
    await page.getByLabel('Certificate file').fill(tls.certFile);
    await page.getByLabel('Key file').fill(tls.keyFile);
  }
  await page.getByRole('button', { name: 'Create' }).click();
}

/** Waits until the running SPA has drawn its heading; it is at `/ui/` of `url`. */
async function expectInspector(page: Page, url: string): Promise<void> {
  await page.getByRole('heading', { name: 'Kapsle' }).waitFor(LANDING);
  expect(page.url()).toBe(`${url}/ui/`);
}

const message = z.looseObject({ type: z.string().optional() });

/** The `type` of each message a WebSocket to `url` brings the page. Call it before the page opens one. */
function receivedFrom(page: Page, url: string): readonly (string | undefined)[] {
  const types: (string | undefined)[] = [];
  page.on('websocket', (socket) => {
    if (socket.url() !== url) return;
    socket.on('framereceived', ({ payload }) => {
      types.push(message.parse(JSON.parse(String(payload))).type);
    });
  });
  return types;
}

/** Forwards each connection on `port` to `target`, as a reverse proxy in front of the api. */
async function forward(port: number, target: number): Promise<void> {
  const sockets = new Set<Socket>();
  const join = (a: Socket, b: Socket): void => {
    sockets.add(a);
    a.on('error', () => a.destroy());
    a.on('close', () => {
      sockets.delete(a);
      b.destroy();
    });
    a.pipe(b);
  };
  const server = createServer((from) => {
    const to = connect(target, HOST);
    join(from, to);
    join(to, from);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, resolve);
  });
  onTestFinished(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    for (const socket of sockets) socket.destroy();
    await closed;
  });
}

uiE2e(config, (test, profile) => {
  test.for(['auto', 'always'] as const)(
    '[03 §6.3] `%s`: the form is sent, the page lands on `/ui/` of the new api and the SPA mounts',
    TIMEOUT,
    async (enabled) => {
      const node = await platform.startSetupNode(config, enabled);
      const port = await freePort();
      const api = `http://${HOST}:${String(port)}`;
      const page = await platform.openPage({ url: node.url, otherUrls: [api] }, profile);

      await sendForm(page, { port });

      await expectInspector(page, api);
    },
  );

  test(
    '[03 §6.3] without a public URL the Inspector opens and its WebSocket gets the server hello',
    TIMEOUT,
    async () => {
      const node = await platform.startSetupNode(config, 'auto');
      const port = await freePort();
      const api = `http://${HOST}:${String(port)}`;
      const page = await platform.openPage({ url: node.url, otherUrls: [api] }, profile);
      const received = receivedFrom(page, `ws://${HOST}:${String(port)}/ws`);

      await sendForm(page, { port });

      await expectInspector(page, api);
      await expect.poll(() => received, API_START).toContain('hello');
    },
  );

  test(
    '[03 §6.3] the page lands there too when the URL refuses the first request',
    TIMEOUT,
    async () => {
      const node = await platform.startSetupNode(config, 'auto');
      const port = await freePort();
      const publicPort = await freePort();
      const publicUrl = `http://${HOST}:${String(publicPort)}`;
      const page = await platform.openPage({ url: node.url, otherUrls: [publicUrl] }, profile);
      // the api starts after the 201; here nothing listens at its URL until the page has asked
      const refused = page.waitForEvent('requestfailed', {
        predicate: (request) => request.url().startsWith(publicUrl),
        ...LANDING,
      });

      await Promise.all([refused, sendForm(page, { port, publicUrl })]);
      await vi.waitFor(() => http({ port, path: '/' }), API_START);
      await forward(publicPort, port);

      await expectInspector(page, publicUrl);
    },
  );

  test(
    '[03 §6.1] with a self-signed certificate the browser is still sent to the `https` URL',
    TIMEOUT,
    async ({ ctx }) => {
      const node = await platform.startSetupNode(config, 'auto');
      const port = await freePort();
      const api = `https://${HOST}:${String(port)}`;
      const tls = await certificate(ctx.dir);
      const page = await platform.openPage({ url: node.url, otherUrls: [api] }, profile);
      // only asked for: the browser does not trust the certificate, so the SPA does not load
      const sent = page.waitForRequest(
        (request) => request.isNavigationRequest() && request.url() === `${api}/`,
        LANDING,
      );

      await Promise.all([sent, sendForm(page, { port, tls })]);

      const ca = await readFile(tls.certFile, 'utf8');
      const answer = await vi.waitFor(() => http({ port, path: '/', ca }), API_START);
      expect(answer.headers.location).toBe('/ui/');
    },
  );
});
