import type { Session, WsExtension } from '@kapsle/ws-kit';
import { expect } from 'vitest';
import { z } from 'zod';

import { e2e, makeConfig } from '../harness/define.js';
import { client, openSession } from '../harness/ws.js';
import { runtimeDir, startApi, startDriver } from '../harness/ws-driver.js';
import { frames, type Frame } from '../harness/ws-frames.js';

const config = makeConfig({
  id: 'ws-backpressure',
  title: 'a WebSocket client that does not read',
  description: 'Real socket, two dispatchers and a fixture driver (33 §6.3, §13)',
});

const R1 = 'd1:r1';
/** Together far above what the kernel buffers for a client that does not read. */
const EVENTS = 100;
const PAD = 'x'.repeat(256 * 1024);

const numbered = z.looseObject({ n: z.number() });
const numberOf = (frame: Frame): number => numbered.parse(frame.value).n;

e2e(config, (test) => {
  test('[33 §13] it gets only the newest value per address, then 4429', async ({ ctx }) => {
    const dir = await runtimeDir(ctx);
    const driver = await startDriver(dir);
    let n = 0;
    let latest = 0;
    let slowId: string | undefined;
    let dropped: (() => void) | undefined;
    const closed = new Promise<void>((resolve) => {
      dropped = resolve;
    });
    const extension: WsExtension = {
      // every event carries the number of its change; those of the slow client are large
      onPush: (session: Session, push) => ({
        ...push,
        value: { n: latest, pad: session.hello['client'] === 'slow' ? PAD : '' },
      }),
      onConnection: (session) => {
        if (session.hello['client'] === 'slow') slowId = session.id;
        return Promise.resolve();
      },
      onClose: (session) => {
        if (session.id === slowId) dropped?.();
      },
    };
    const { port } = await startApi(dir, { extensions: [extension], stallMs: 10_000 });
    const quick = await openSession(port);
    // `openSession` names no client, and the extension tells the two apart by it
    const slow = client(`ws://127.0.0.1:${String(port)}/ws`);
    await slow.opened;
    slow.send({ type: 'hello', v: 1, client: 'slow' });
    await slow.messages.next();
    const inQuick = frames(quick);
    const inSlow = frames(slow);
    await expect.poll(async () => (await inQuick.ask('GET', R1)).at(-1)?.ok).toBe(true);
    await inQuick.subscribe(R1);
    await inSlow.subscribe(R1);
    await inSlow.next();

    const change = async (): Promise<void> => {
      n += 1;
      latest = n;
      driver.r1.set('@', n % 2 === 1);
      await inQuick.until((frame) => frame.address === R1 && numberOf(frame) === n);
    };

    slow.socket.pause();
    for (let i = 0; i < EVENTS; i += 1) await change();
    slow.socket.resume();
    const got = await inSlow.until((frame) => numberOf(frame) === EVENTS);
    const numbers = got.map(numberOf);
    expect(numbers.length).toBeLessThan(EVENTS);
    expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b));

    slow.socket.pause();
    // the kernel may take all that is buffered, so keep the changes coming until the server gives up
    const server = { gone: false };
    void closed.then(() => {
      server.gone = true;
    });
    while (!server.gone) await change();
    slow.socket.resume();
    await expect(slow.closed).resolves.toBe(4429);
  }, 60_000);
});
