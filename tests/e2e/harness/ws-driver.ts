/** A fixture driver and the api `ws` over real dispatchers and a real listener (33 §13). */
import { FixtureDriver, fixtureTypes, type FixtureDevice } from '@kapsle/driver-kit/testing';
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
  type Response,
} from '@kapsle/module-sdk';
import { fakeContext, FakeLogger } from '@kapsle/module-sdk/testing';
import { createWsListener, type WsExtension, type WsListenerOptions } from '@kapsle/ws-kit';
import { onTestFinished } from 'vitest';

import type { E2eContext } from './context.js';

const D1: DriverId = driverId('d1');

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
  let closed: Promise<void> | undefined;
  const close = (): Promise<void> => (closed ??= made.close());
  onTestFinished(close);
  return { messaging: made.messaging, close };
}

/** What a test does with a request before the driver's answer goes back. */
export type Answering = (req: Request, answer: Promise<Response>) => Promise<Response>;

export interface StartedDriver {
  readonly r1: FixtureDevice<(typeof fixtureTypes.ro)['fields']>;
  readonly r2: FixtureDevice<(typeof fixtureTypes.ro)['fields']>;
  /** Every request that reached the driver. */
  readonly seen: readonly Request[];
  kill(): Promise<void>;
}

/**
 * A fixture driver `d1` with the relay outputs `r1` and `r2`, behind a real dispatcher. `kill`
 * closes its socket and links, as the death of its worker does for the api (05 §12). `more` binds
 * further devices.
 */
export async function startDriver(
  dir: string,
  answering?: Answering,
  more?: (driver: FixtureDriver) => void,
): Promise<StartedDriver> {
  const ctx = fakeContext({ id: D1 });
  const driver = new FixtureDriver(ctx);
  const r1 = driver.bind(tail('r1'), fixtureTypes.ro, { '@': false });
  const r2 = driver.bind(tail('r2'), fixtureTypes.ro, { '@': false });
  more?.(driver);
  driver.attach();
  const { peer } = driver;
  if (typeof peer === 'function') throw new Error('the peer of a FixtureDriver is an object');

  const seen: Request[] = [];
  const served = await dispatcher(dir, D1, 'driver', []);
  served.messaging.onSubscribe((pattern) => peer.expand?.(pattern) ?? [pattern]);
  peer.onEmit?.((changed, value) => {
    served.messaging.emit(changed, value);
  });
  served.messaging.onRequest((req) => {
    seen.push(req);
    // a handler gets the bare tail (05 §4), the peer takes the full address
    const answer = peer.onRequest({ ...req, address: address(D1, tail(req.address)) });
    return answering?.(req, answer) ?? answer;
  });
  return { r1, r2, seen, kill: () => served.close() };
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

/** What a test sets of the listener. */
export type ApiSetup = Pick<WsListenerOptions, 'highWaterBytes' | 'stallMs'> & {
  readonly extensions?: readonly WsExtension[];
  /** Builds, in place of `extensions`, those that have a context (33 §7). */
  readonly hosted?: (
    messaging: Dispatcher['messaging'],
  ) => Pick<WsListenerOptions, 'extensions' | 'contexts'>;
};

/** The messaging of the api `ws`, once its link to `d1` is up. */
export async function apiMessaging(dir: string): Promise<Dispatcher['messaging']> {
  const { messaging } = await dispatcher(dir, driverId('ws'), 'api', [D1]);
  await linked(messaging);
  return messaging;
}

/** The api `ws`, linked to `d1`, with its listener on a free loopback port. */
export async function startApi(
  dir: string,
  setup: ApiSetup = {},
): Promise<{ readonly port: number; readonly messaging: Dispatcher['messaging'] }> {
  const messaging = await apiMessaging(dir);
  const { extensions = [], hosted, ...options } = setup;
  const listener = createWsListener({
    ...options,
    apiId: apiId('ws'),
    kapsleVersion: '1.2.3',
    messaging,
    listen: { host: '127.0.0.1', port: 0 },
    mdns: false,
    ...(hosted?.(messaging) ?? {
      extensions: extensions.map((extension, i) => ({ id: `ext${String(i)}`, extension })),
    }),
    clock: new SystemClock(),
    log: new FakeLogger(),
  });
  const port = await listener.start();
  onTestFinished(() => listener.stop());
  return { port, messaging };
}

export async function runtimeDir(ctx: E2eContext): Promise<string> {
  const dir = await prepareRuntimeDir({ mode: 'user', override: ctx.env.KAPSLE_RUNTIME_DIR });
  if (!dir.ok) throw new Error(dir.kind);
  return dir.path;
}
