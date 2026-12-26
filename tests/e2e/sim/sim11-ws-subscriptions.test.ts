import type { Response } from '@kapsle/module-sdk';
import { expect } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { openSession } from '../harness/ws.js';
import { runtimeDir, startApi, startDriver } from '../harness/ws-driver.js';
import { frames, type Frames } from '../harness/ws-frames.js';

const config = makeConfig({
  id: 'ws-subscriptions',
  title: 'subscriptions of WebSocket sessions to a driver',
  description: 'Listener, two dispatchers over a Unix socket and a fixture driver (33 §6, §13)',
});

const R1 = 'd1:r1';

/**
 * The first subscriber of an address: waits also for the driver's event of the new subscription
 * (05 §7.1), so that its read is over before the test goes on.
 */
async function subscribeFirst(session: Frames): Promise<void> {
  const got = await session.ask('SUBSCRIBE', R1);
  expect(got.at(-1)?.ok).toBe(true);
  if (!got.some((frame) => frame.seq !== undefined)) {
    await session.until((frame) => frame.seq !== undefined);
  }
}

e2e(config, (test) => {
  test('[33 §13] two sessions on one address: one internal subscription, gone after both leave', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    const driver = await startDriver(dir);
    const { port, messaging } = await startApi(dir);
    const a = await openSession(port);
    const b = await openSession(port);
    const internal = (): readonly string[] =>
      messaging.listSubscriptions().filter((at) => at === R1);
    const inA = frames(a);
    const inB = frames(b);
    // `unknown-address` until the api has read the driver's introspection
    await expect.poll(async () => (await inA.ask('GET', R1)).at(-1)?.ok).toBe(true);

    await expect(inA.ask('SUBSCRIBE', R1)).resolves.toMatchObject([{ ok: true }]);
    await inB.subscribe(R1);
    expect(internal()).toEqual([R1]);

    a.socket.close();
    await a.closed;
    driver.r1.set('@', true);
    await inB.until((frame) => frame.address === R1 && frame.value === true);
    expect(internal()).toEqual([R1]);
    b.socket.close();
    await b.closed;
    await expect.poll(internal).toEqual([]);
  });

  test('[33 §13] SUBSCRIBE is followed by a read without seq', async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    await startDriver(dir);
    const { port } = await startApi(dir);
    const first = frames(await openSession(port));
    const second = frames(await openSession(port));
    await expect.poll(async () => (await first.ask('GET', R1)).at(-1)?.ok).toBe(true);
    await subscribeFirst(first);

    await expect(second.ask('SUBSCRIBE', R1)).resolves.toMatchObject([{ ok: true }]);

    await expect(second.next()).resolves.toEqual({ address: R1, value: false });
  });

  test("[33 §13] a read older than a driver's event is dropped", async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    let hold = false;
    let release: (() => void) | undefined;
    const driver = await startDriver(dir, (req, answer) => {
      if (!hold || req.method !== 'GET' || req.address !== 'r1') return answer;
      hold = false;
      // the answer is made now, and leaves when the test says
      return answer.then(
        (res) =>
          new Promise<Response>((resolve) => {
            release = () => {
              resolve(res);
            };
          }),
      );
    });
    const { port } = await startApi(dir);
    const first = frames(await openSession(port));
    const second = frames(await openSession(port));
    await expect.poll(async () => (await first.ask('GET', R1)).at(-1)?.ok).toBe(true);
    await subscribeFirst(first);
    hold = true;

    await second.subscribe(R1);
    await expect.poll(() => release).toBeDefined();
    driver.r1.set('@', true);
    await expect(second.next()).resolves.toMatchObject({ address: R1, value: true });
    release?.();

    // the held answer is ahead of this one on the link
    const rest = await second.ask('GET', 'd1:r2');
    expect(rest.filter((frame) => frame.address === R1)).toEqual([]);
  });
});
