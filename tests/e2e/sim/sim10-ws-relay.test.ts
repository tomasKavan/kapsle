import { FixtureDriver, fixtureTypes } from '@kapsle/driver-kit/testing';
import { createDispatcher, prepareRuntimeDir, type Dispatcher } from '@kapsle/main';
import {
  address,
  apiId,
  driverId,
  SystemClock,
  tail,
  type DriverId,
  type InstanceKind,
  type Request,
} from '@kapsle/module-sdk';
import { fakeContext, FakeLogger } from '@kapsle/module-sdk/testing';
import { createWsListener } from '@kapsle/ws-kit';
import { expect, onTestFinished } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { openSession } from '../harness/ws.js';

const config = makeConfig({
  id: 'ws-relay',
  title: 'a request relayed from a WebSocket to a driver',
  description: 'Listener, two dispatchers over a Unix socket and a fixture driver (33 §5, §13)',
});

const D1 = driverId('d1');

async function dispatcher(
  dir: string,
  instanceId: DriverId,
  instanceType: InstanceKind,
  links: readonly DriverId[],
): Promise<Dispatcher> {
  const made = await createDispatcher({
    instanceId,
    instanceType,
    runtimeDir: dir,
    links,
    clock: new SystemClock(),
    log: new FakeLogger(),
  });
  onTestFinished(() => made.close());
  return made;
}

/** A fixture driver `d1` with the relay `r1`, behind a real dispatcher. */
async function startDriver(dir: string) {
  const ctx = fakeContext({ id: D1 });
  const driver = new FixtureDriver(ctx);
  const relay = driver.bind(tail('r1'), fixtureTypes.ro, { '@': false });
  driver.attach();
  const { peer } = driver;
  if (typeof peer === 'function') throw new Error('the peer of a FixtureDriver is an object');

  const seen: Request[] = [];
  const served = await dispatcher(dir, D1, 'driver', []);
  served.messaging.onRequest((req) => {
    seen.push(req);
    // a handler gets the bare tail (05 §4), the peer takes the full address
    return peer.onRequest({ ...req, address: address(D1, tail(req.address)) });
  });
  return { relay, seen };
}

/** Resolves once a link of `messaging` is up. */
function linked(messaging: Dispatcher['messaging']): Promise<void> {
  return new Promise((resolve) => {
    const check = (): void => {
      if (messaging.links().some(({ up }) => up)) resolve();
    };
    messaging.onLink(check);
    check();
  });
}

/** The listener of the api `ws` on a free loopback port. */
async function listen(messaging: Dispatcher['messaging']): Promise<number> {
  const clock = new SystemClock();
  const listener = createWsListener({
    apiId: apiId('ws'),
    kapsleVersion: '1.2.3',
    messaging,
    listen: { host: '127.0.0.1', port: 0 },
    mdns: false,
    extensions: [],
    clock,
    log: new FakeLogger(),
  });
  const port = await listener.start();
  onTestFinished(() => listener.stop());
  return port;
}

/** The api `ws`, linked to `d1`, with its listener. */
async function startApi(dir: string): Promise<number> {
  const { messaging } = await dispatcher(dir, driverId('ws'), 'api', [D1]);
  await linked(messaging);
  return listen(messaging);
}

async function runtimeDir(ctx: E2eContext): Promise<string> {
  const dir = await prepareRuntimeDir({ mode: 'user', override: ctx.env.KAPSLE_RUNTIME_DIR });
  if (!dir.ok) throw new Error(dir.kind);
  return dir.path;
}

e2e(config, (test) => {
  test('[33 §13] a request and its response pass over a real socket to a fixture driver', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    const { relay, seen } = await startDriver(dir);
    const session = await openSession(await startApi(dir));
    let sent = 0;
    const ask = async (method: 'GET' | 'SET', payload?: boolean): Promise<unknown> => {
      sent += 1;
      session.send({ id: String(sent), address: 'd1:r1', method, payload });
      return session.messages.next();
    };
    // `not-ready` until the api has read the driver's introspection (33 §5)
    await expect.poll(() => ask('GET')).toMatchObject({ ok: true, body: false });

    await expect(ask('SET', true)).resolves.toEqual({ re: String(sent), ok: true, body: true });

    expect(relay.sets).toEqual([{ field: '@', value: true }]);
    const written = seen.filter((req) => req.method === 'SET');
    const [origin, ...more] = written.map((req) => req.origin);
    expect(more).toEqual([]);
    expect(origin).toMatchObject({ instanceId: 'ws', instanceType: 'api' });
    expect(session.hello).toMatchObject({ session: origin?.client });
    expect(origin?.client).toBeDefined();
  });

  test('[29 §6] a driver that starts after the api is relayed once its link is up', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    const { messaging } = await dispatcher(dir, driverId('ws'), 'api', [D1]);
    const session = await openSession(await listen(messaging));
    let sent = 0;
    const get = async (): Promise<unknown> => {
      sent += 1;
      session.send({ id: String(sent), address: 'd1:r1', method: 'GET' });
      return session.messages.next();
    };
    await expect(get()).resolves.toMatchObject({ ok: false, error: { kind: 'not-ready' } });

    await startDriver(dir);
    await linked(messaging);

    await expect.poll(get, { timeout: 10_000 }).toMatchObject({ ok: true, body: false });
  });
});
