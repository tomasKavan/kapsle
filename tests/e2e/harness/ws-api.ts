/** The module `api-ws` as `main` hosts it, over a real dispatcher and the real `ws-kit` (33). */
import { wsPlugin } from '@kapsle/api-ws';
import type { Value } from '@kapsle/client';
import { createDispatcher } from '@kapsle/main';
import {
  apiId,
  createKit,
  driverId,
  SystemClock,
  type DriverId,
  type InstanceContext,
  type PluginRegistry,
} from '@kapsle/module-sdk';
import { fakeContext, FakeLogger, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { ws, type WsKit } from '@kapsle/ws-kit';
import { onTestFinished } from 'vitest';

export interface WsApiSetup {
  /** The directory of the dispatchers' sockets. */
  readonly runtimeDir: string;
  /** The wire form of the api's config; `mdns` is off unless it says otherwise. */
  readonly config?: Readonly<Record<string, Value>>;
  /** `drivers:`; `d1` by default. */
  readonly links?: readonly DriverId[];
  /** The registry the extensions of `config` are resolved from. */
  readonly plugins?: PluginRegistry;
  /** `ctx.stateDir`; `runtimeDir` by default. The api writes there (33 §9). */
  readonly stateDir?: string;
}

/** An api `ws` under test. */
export interface WsApi {
  start(): Promise<void>;
  drain(): Promise<void>;
  /** Stops once: the test may, and so does the end of the test. */
  stop(): Promise<void>;
}

/** The api `ws`, configured and not started; stopped at the end of the test. */
export async function createWsApi(setup: WsApiSetup): Promise<WsApi> {
  const {
    links = [driverId('d1')],
    plugins = new FakePluginRegistry(),
    stateDir = setup.runtimeDir,
  } = setup;
  const dispatcher = await createDispatcher({
    instanceId: driverId('ws'),
    instanceType: 'api',
    runtimeDir: setup.runtimeDir,
    links,
    clock: new SystemClock(),
    log: new FakeLogger(),
  });
  onTestFinished(() => dispatcher.close());
  const { messaging } = dispatcher;
  await new Promise<void>((resolve) => {
    const check = (): void => {
      if (messaging.links().some(({ up }) => up)) resolve();
    };
    messaging.onLink(check);
    check();
  });

  const descriptor = await wsPlugin(
    createKit<WsKit>('api', { hostKits: { driver: {}, api: { ws } }, plugins }),
  );
  const ctx: InstanceContext = {
    ...fakeContext({ stateDir }),
    plugins,
    id: apiId('ws'),
    type: 'ws',
    clock: new SystemClock(),
    messaging,
  };
  const instance = descriptor.createInstance(ctx);
  await instance.configure(descriptor.config.codec.decode({ mdns: false, ...setup.config }));
  let stopped: Promise<void> | undefined;
  const stop = (): Promise<void> => (stopped ??= instance.stop());
  // runs before the dispatcher closes
  onTestFinished(stop);
  return { start: () => instance.start(), drain: () => instance.drain(), stop };
}

/** {@link createWsApi}, started. */
export async function startWsApi(setup: WsApiSetup): Promise<WsApi> {
  const api = await createWsApi(setup);
  await api.start();
  return api;
}
