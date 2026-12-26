/**
 * A killed driver is one whose dispatcher closed: for the api that is what the death of its worker
 * is, a dropped connection (05 §12).
 */
import type { Response } from '@kapsle/module-sdk';
import { expect } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { openSession } from '../harness/ws.js';
import { runtimeDir, startApi, startDriver } from '../harness/ws-driver.js';
import { frames, type Frame } from '../harness/ws-frames.js';

const config = makeConfig({
  id: 'ws-loss',
  title: 'loss and return of a driver, as a WebSocket session sees them',
  description: 'Listener, two dispatchers over a Unix socket and a fixture driver (29 §7, §11)',
});

const links = (up: boolean) => [{ driver: 'd1', up }];

const isLinks =
  (up: boolean) =>
  (frame: Frame): boolean =>
    frame.address === '$links' && JSON.stringify(frame.value) === JSON.stringify(links(up));

/** A session subscribed to `$links`, `d1:r1` and `d1:r2`. */
async function watching(port: number) {
  const session = frames(await openSession(port));
  await expect.poll(async () => (await session.ask('GET', 'd1:r1')).at(-1)?.ok).toBe(true);
  for (const at of ['$links', 'd1:r1', 'd1:r2']) await session.subscribe(at);
  return session;
}

/** Waits for a value of each output, `value`. */
async function fresh(session: ReturnType<typeof frames>, value: boolean): Promise<void> {
  const waiting = new Set(['d1:r1', 'd1:r2']);
  await session.until((frame) => {
    if (frame.address !== undefined && frame.value === value) waiting.delete(frame.address);
    return waiting.size === 0;
  });
}

e2e(config, (test) => {
  test('[33 §13] kill the driver: $links down; respawn: up and a fresh value per subscription', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    const driver = await startDriver(dir);
    const { port } = await startApi(dir);
    const session = await watching(port);

    await driver.kill();
    await session.until(isLinks(false));
    await startDriver(dir);

    await session.until(isLinks(true));
    await fresh(session, false);
  }, 20_000);

  test('[29 §11] down, then up with fresh values; a write in flight is not sent again', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    let writing: (() => void) | undefined;
    const arrived = new Promise<void>((resolve) => {
      writing = resolve;
    });
    const driver = await startDriver(dir, (req, answer) => {
      if (req.method !== 'SET') return answer;
      writing?.();
      return new Promise<Response>(() => undefined);
    });
    const { port } = await startApi(dir);
    const session = await watching(port);

    const written = session.ask('SET', 'd1:r1', true);
    await arrived;
    await driver.kill();
    const got = await written;
    expect(got.at(-1)).toMatchObject({ ok: false, error: { kind: 'link-down' } });
    if (!got.some(isLinks(false))) await session.until(isLinks(false));
    const next = await startDriver(dir);
    next.r1.set('@', true);
    next.r2.set('@', true);

    await session.until(isLinks(true));
    await fresh(session, true);
    expect(next.seen.filter((req) => req.method === 'SET')).toEqual([]);
  }, 20_000);
});
