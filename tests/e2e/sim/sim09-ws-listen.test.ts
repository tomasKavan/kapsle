import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { apiId } from '@kapsle/module-sdk';
import type { HttpRoute, TlsFiles } from '@kapsle/ws-kit';
import { Bonjour, type Service } from 'bonjour-service';
import { expect, onTestFinished } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import {
  certificate,
  client,
  freePort,
  http,
  serving,
  startListener,
  upgradeStatus,
} from '../harness/ws.js';

const config = makeConfig({
  id: 'ws-listen',
  title: 'where a listener listens and what it advertises',
  description: 'Host and port, TLS from files and mDNS (29 §3, §9; 33 §8)',
});

/** Browses `_kapsle._tcp`; `up` and `down` resolve for the service on `port`. */
function browse() {
  const bonjour = new Bonjour();
  const ups: Service[] = [];
  const downs: Service[] = [];
  const waiting = new Set<() => void>();
  const wake = (): void => {
    for (const check of waiting) check();
  };
  const browser = bonjour.find({ type: 'kapsle', protocol: 'tcp' });
  browser.on('up', (service) => {
    ups.push(service);
    wake();
  });
  browser.on('down', (service) => {
    downs.push(service);
    wake();
  });
  onTestFinished(() => {
    browser.stop();
    bonjour.destroy();
  });
  const find = (list: readonly Service[], port: number): Promise<Service> =>
    new Promise((resolve) => {
      const check = (): void => {
        const service = list.find((s) => s.port === port);
        if (service === undefined) return;
        waiting.delete(check);
        resolve(service);
      };
      waiting.add(check);
      check();
    });
  return { ups, up: (port: number) => find(ups, port), down: (port: number) => find(downs, port) };
}

e2e(config, (test) => {
  test('[29 §9] listens on the configured host and port only', async () => {
    const wanted = await freePort();

    const { port } = await startListener({ listen: { host: '127.0.0.1', port: wanted } });

    expect(port).toBe(wanted);
    expect((await http({ port, path: '/health' })).status).toBe(200);
    await expect(http({ port, host: '::1', path: '/health' })).rejects.toThrow('ECONNREFUSED');
  });

  test('[29 §9] a taken port rejects start, naming the port', async () => {
    const { port } = await startListener();

    await expect(
      startListener({ apiId: apiId('second'), listen: { host: '127.0.0.1', port } }),
    ).rejects.toThrow(String(port));
    expect((await http({ port, path: '/health' })).status).toBe(200);
  });

  test('[29 §9] with certFile and keyFile it speaks https and wss only', async ({ ctx }) => {
    const tls = await certificate(ctx.dir);
    const url: HttpRoute = {
      method: 'GET',
      path: '/url',
      handle: (req) => Promise.resolve(new Response(req.url)),
    };
    const { port } = await startListener({
      listen: { host: '127.0.0.1', port: 0, tls },
      extensions: [serving(url)],
    });
    const ca = await readFile(tls.certFile, 'utf8');

    const answer = await http({ port, ca, path: '/url', headers: { host: 'node.example' } });
    expect(answer).toMatchObject({ status: 200, body: 'https://node.example/url' });
    const session = client(`wss://127.0.0.1:${String(port)}/ws`, { ca });
    await session.opened;
    session.send({ type: 'hello', v: 1 });
    expect(await session.messages.next()).toMatchObject({ type: 'hello', apiId: 'ws' });

    await expect(http({ port, path: '/health' })).rejects.toThrow();
    await expect(upgradeStatus(`ws://127.0.0.1:${String(port)}/ws`)).rejects.toThrow();
  });

  test('[29 §9] a missing or invalid certificate or key file rejects start', async ({ ctx }) => {
    const good = await certificate(ctx.dir);
    const junk = path.join(ctx.dir, 'junk.pem');
    await writeFile(junk, 'not a PEM file');
    const missing = path.join(ctx.dir, 'missing.pem');
    const listen = (tls: TlsFiles) => ({ listen: { host: '127.0.0.1', port: 0, tls } });

    // The good pair starts, so each rejection is the bad file's.
    await startListener(listen(good));
    for (const file of [missing, junk]) {
      await expect(startListener(listen({ ...good, certFile: file }))).rejects.toThrow();
      await expect(startListener(listen({ ...good, keyFile: file }))).rejects.toThrow();
    }
  });

  test('[33 §8] by default it advertises _kapsle._tcp with its port and TXT record', async () => {
    const browser = browse();

    const { port } = await startListener({
      apiId: apiId('panel'),
      defaultMdns: true,
      extensions: [{ mdnsTxt: () => ({ nodeId: 'n-1', fp: 'ab12' }) }],
    });
    const service = await browser.up(port);

    expect(service).toMatchObject({ type: 'kapsle', protocol: 'tcp', port });
    expect(service.txt).toEqual({
      apiId: 'panel',
      v: '1',
      path: '/ws',
      nodeId: 'n-1',
      fp: 'ab12',
    });
  });

  test('[33 §8] with mdns: false it advertises nothing', async () => {
    const browser = browse();
    const quiet = await startListener({ apiId: apiId('quiet'), mdns: false });

    // Advertised after the quiet one, so its arrival shows the browser is listening.
    const loud = await startListener({ apiId: apiId('loud'), mdns: true });
    await browser.up(loud.port);

    expect(browser.ups.map((service) => service.port)).not.toContain(quiet.port);
  });

  test('[29 §3] stop withdraws the advertisement', async () => {
    const browser = browse();
    const { port, stop } = await startListener({ apiId: apiId('leaving'), mdns: true });
    await browser.up(port);
    const gone = browser.down(port);

    await stop();

    await expect(gone).resolves.toMatchObject({ port });
  });
});
