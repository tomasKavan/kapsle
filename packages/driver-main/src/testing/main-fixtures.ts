// What the tests of the `main` driver start from: the plugin on a fake context with a
// `FakeMainControl`, hosted as `main` does it (createInstance, configure, start).
import { readFileSync } from 'node:fs';

import { driverKit } from '@kapsle/driver-kit';
import {
  address,
  createKit,
  deadlineFrom,
  driverId,
  messageId,
  millis,
  tail,
  type ControlSnapshot,
  type InstanceInfo,
  type ModuleDescriptor,
  type ModuleInstance,
  type Request,
  type Response,
  type Value as Payload,
} from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry, type FakeContext } from '@kapsle/module-sdk/testing';

import type { MainConfig } from '../main-config.js';
import type { MainDriverDeps } from '../main-driver.js';
import { createMainPlugin } from '../main-plugin.js';
import { FakeMainControl } from './fake-main-control.js';

/** The body of a response; `driver-main` may not import `client`, which names the type. */
export type Value = Extract<Response, { readonly ok: true }>['body'];

/** A property of parsed JSON or of an imported module. */
export function member(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

/** `kapsle.contributes` of this package's manifest. */
export function contributions(): readonly unknown[] {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  );
  const contributes = member(member(manifest, 'kapsle'), 'contributes');
  if (!Array.isArray(contributes)) throw new Error('package.json has no kapsle.contributes');
  return contributes;
}

type Factory = (kit: unknown) => object | Promise<object>;

const isFactory = (x: unknown): x is Factory => typeof x === 'function';

/** The export a manifest entry names, loaded from source. */
export async function exported(entry: unknown): Promise<Factory> {
  const source = String(member(entry, 'path')).replace('./dist/', '../').replace(/\.js$/, '.ts');
  const module: unknown = await import(new URL(source, import.meta.url).href);
  const factory = member(module, String(member(entry, 'export')));
  if (!isFactory(factory)) throw new Error(`${source} exports no factory`);
  return factory;
}

/** A registry with the `device` plugins of the manifest (09 §3.6). */
export async function deviceRegistry(): Promise<FakePluginRegistry> {
  const plugins = new FakePluginRegistry();
  for (const entry of contributions()) {
    if (member(entry, 'kind') !== 'device') continue;
    const factory = await exported(entry);
    plugins.add('device', String(member(entry, 'id')), await factory(createKit('device')));
  }
  return plugins;
}

/** The descriptor `main` gets from the plugin of the driver. */
export async function describePlugin(
  plugins: FakePluginRegistry,
  deps?: MainDriverDeps,
): Promise<ModuleDescriptor<MainConfig>> {
  const kit = createKit<{ readonly driverKit: typeof driverKit }>('driver', {
    hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
    plugins,
  });
  return createMainPlugin(deps)(kit);
}

export interface Booted {
  readonly ctx: FakeContext;
  readonly control: FakeMainControl;
  readonly instance: ModuleInstance<MainConfig>;
  /** What the driver gave to `onRequest`. */
  readonly handler: (req: Request) => Promise<Response>;
}

/** The `main` driver, configured and started. */
export async function boot(
  initial: Partial<ControlSnapshot> = {},
  plugins?: FakePluginRegistry,
  stateDir?: string,
  deps?: MainDriverDeps,
): Promise<Booted> {
  const registry = plugins ?? (await deviceRegistry());
  const control = new FakeMainControl(initial);
  const ctx = fakeContext({
    plugins: registry,
    id: driverId('main'),
    type: 'main',
    mainControl: control,
    ...(stateDir !== undefined && { stateDir }),
  });
  let handler: Booted['handler'] | undefined;
  const register = ctx.messaging.onRequest.bind(ctx.messaging);
  ctx.messaging.onRequest = (given) => {
    handler = given;
    register(given);
  };
  const instance = (await describePlugin(registry, deps)).createInstance(ctx);
  await instance.configure({});
  await instance.start();
  await settle();
  if (handler === undefined) throw new Error('the driver registered no onRequest');
  return { ctx, control, instance, handler };
}

/**
 * A `CALL` with its own deadline, given to the handler directly: `request()` would answer
 * `deadline-exceeded` itself and hide what the driver answers. `answer()` is `undefined` until
 * the driver has answered.
 */
export async function callWithDeadline(
  { ctx, handler }: Booted,
  at: string,
  payload: Payload,
  budgetMs: number,
): Promise<{ answer: () => Response | undefined }> {
  // The `address` a handler sees is the bare tail (05 §4), which `address()` cannot build.
  const isBare = (value: string): value is Request['address'] => value.length > 0;
  if (!isBare(at)) throw new RangeError('an empty tail');
  let answered: Response | undefined;
  void handler({
    v: 1,
    id: messageId('with-deadline'),
    address: at,
    method: 'CALL',
    payload,
    deadline: deadlineFrom(ctx.clock, millis(budgetMs)),
    origin: { instanceId: driverId('ui'), instanceType: 'api' },
  }).then((res) => {
    answered = res;
  });
  await settle();
  return { answer: () => answered };
}

/** Lets everything that waits for no timer run. */
export function settle(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}

/** The body of a `GET` that has to succeed. */
export async function read({ ctx }: Booted, at: string): Promise<Value> {
  const res = await ctx.messaging.request({
    address: address(driverId('main'), tail(at)),
    method: 'GET',
  });
  if (!res.ok) throw new Error(`GET ${at}: ${res.error.kind}`);
  return res.body;
}

/** A `CALL` on one of the driver's methods. */
export function call({ ctx }: Booted, at: string, payload?: Payload): Promise<Response> {
  return ctx.messaging.request({
    address: address(driverId('main'), tail(at)),
    method: 'CALL',
    ...(payload === undefined ? {} : { payload }),
  });
}

/** The error kind of a response, the domain kind for a `domain-error`; `'ok'` for a success. */
export function failure(res: Response): string {
  if (res.ok) return 'ok';
  return res.error.kind === 'domain-error' ? res.error.domainErrorKind : res.error.kind;
}

/** What was emitted on `at` so far. */
export function emitted({ ctx }: Booted, at: string): Value[] {
  const wanted = address(driverId('main'), tail(at));
  return ctx.messaging.events
    .filter((event) => event.address === wanted)
    .map((event) => event.value);
}

/** An instance that runs, from the dynamic file unless `patch` says otherwise. */
export function instanceInfo(
  key: InstanceInfo['key'],
  patch: Partial<InstanceInfo> = {},
): InstanceInfo {
  const [namespace, id = ''] = key.split('.');
  return {
    key,
    id,
    kind: namespace === 'apis' ? 'api' : 'driver',
    type: 'acme.thing',
    source: 'dynamic',
    placement: 'worker_thread',
    state: 'running',
    since: new Date('2026-01-02T03:04:05.000Z'),
    links: [],
    ...patch,
  };
}
