import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { driverKit, type SensorScalar, type SensorTemp } from '@kapsle/driver-kit';
import {
  address,
  createKit,
  driverId,
  isDriverKitIntrospection,
  millis,
  tail,
  type DevicePlugin,
  type DriverKitIntrospection,
  type ModuleDescriptor,
  type ModuleInstance,
  type Response,
} from '@kapsle/module-sdk';
import {
  fakeContext,
  FakeKv,
  FakePluginRegistry,
  type FakeContext,
} from '@kapsle/module-sdk/testing';

import { discoverDevice } from '../discover-device.js';
import type { OnewireConfig } from '../onewire-config.js';
import { createOnewirePlugin } from '../onewire-plugin.js';
import { removeDevice } from '../remove-device.js';
import { storeDevice } from '../store-device.js';
import { FakeOwserver } from './fake-owserver.js';

/** The body of a response; `driver-onewire` may not import `client`, which names the type. */
export type Value = Extract<Response, { readonly ok: true }>['body'];

export interface Feature {
  readonly kind: string;
  readonly attribute: string;
  readonly disabled?: boolean;
}

export interface Chip {
  readonly id: string;
  readonly familyCode: string;
  readonly name?: string;
  readonly features?: readonly Feature[];
}

export const TEMPERATURE: Feature = { kind: 'sensor.temp', attribute: 'temperature' };

export const DS18B20: Chip = {
  id: 'onewire/dallas/ds18b20',
  familyCode: '28',
  name: 'Dallas DS18B20 digital thermometer',
  features: [TEMPERATURE],
};

export const DS2438: Chip = {
  id: 'onewire/maxim/ds2438',
  familyCode: '26',
  name: 'Maxim DS2438 multi-value sensor',
  features: [
    TEMPERATURE,
    { kind: 'sensor.voltage', attribute: 'VDD' },
    { kind: 'sensor.humidity', attribute: 'HIH4000/humidity', disabled: true },
  ],
};

// `driver-kit` exports its sensor types through the manifest only; these have their shape (09 §3.14).
const sensorTemp: DevicePlugin<SensorTemp['fields']> = ({
  device,
  channel,
  optional,
  polled,
  Values,
}) =>
  device('sensor.temp', {
    '@': polled({ value: Values.float32() }, { subscribe: true }),
    valid: optional(polled({ value: Values.bool() }, { subscribe: true })),
    intervalS: optional(channel(Values.uint16())),
  });

const sensor =
  (kind: string): DevicePlugin<SensorScalar['fields']> =>
  ({ device, polled, Values }) =>
    device(kind, { '@': polled({ value: Values.float32() }, { subscribe: true }) });

/** The chip file of 16 §4; JSON is YAML. */
export function chipFile({ id, familyCode, name, features }: Chip): string {
  const [vendor, device] = id.split('/').slice(-2);
  return JSON.stringify({
    schema: 1,
    id,
    transport: 'onewire',
    vendor,
    device,
    name: name ?? id,
    identifies: { familyCode },
    features: features ?? [TEMPERATURE],
  });
}

/** `autogen-onewire.yaml` of 16 §3, with `changes` applied; `undefined` leaves a key out. */
export function autogenFile(changes: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    schema: 1,
    generatedAt: '2026-09-24T10:03:00Z',
    generatedBy: 'run.d',
    transport: { kind: 'owserver', host: '127.0.0.1', port: 4304 },
    ...changes,
  });
}

export const MANUAL: OnewireConfig = {
  source: 'manual',
  transport: { kind: 'owserver', host: '10.0.0.5', port: 4305 },
};

const dirs: string[] = [];
const running: ModuleInstance<OnewireConfig>[] = [];

/** Stops every driver and removes every temp directory; for `afterEach`. */
export async function cleanUp(): Promise<void> {
  for (const instance of running.splice(0)) await instance.stop();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
}

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'onewire-'));
  dirs.push(dir);
  return dir;
}

async function put(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

export function describePlugin(
  plugins: FakePluginRegistry,
  plugin: ReturnType<typeof createOnewirePlugin> = createOnewirePlugin(),
): ModuleDescriptor<OnewireConfig> | Promise<ModuleDescriptor<OnewireConfig>> {
  const kit = createKit<{ readonly driverKit: typeof driverKit }>('driver', {
    hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
    plugins,
  });
  return plugin(kit);
}

export interface World {
  /** Chips that `hw-definition` plugins ship. */
  readonly chips?: readonly Chip[];
  /** Files under `hw_definitions/custom/onewire/`, by their path there. */
  readonly custom?: Readonly<Record<string, string>>;
  /** The text of `autogen-onewire.yaml`; absent: no file. */
  readonly autogen?: string;
  readonly bus?: FakeOwserver;
  /** The kv-store of the instance; give the same one again for a restart. */
  readonly kv?: FakeKv;
}

export interface Built {
  readonly ctx: FakeContext;
  readonly bus: FakeOwserver;
  readonly kv: FakeKv;
  readonly plugins: FakePluginRegistry;
  readonly configDir: string;
  /** Each call of the `owserver` factory. */
  readonly endpoints: readonly { host: string; port: number }[];
  readonly instance: ModuleInstance<OnewireConfig>;
}

/** The driver in its world, not yet configured. */
export async function create(world: World = {}): Promise<Built> {
  const configDir = await tempDir();
  const plugins = new FakePluginRegistry();
  // Every `DeviceType` the driver binds is a `device` plugin (09 §3.6).
  const kit = createKit('device');
  plugins.add('device', 'onewire.discover', await discoverDevice(kit));
  plugins.add('device', 'onewire.store', await storeDevice(kit));
  plugins.add('device', 'onewire.remove', await removeDevice(kit));
  plugins.add('device', 'sensor.temp', await sensorTemp(kit));
  for (const kind of ['sensor.voltage', 'sensor.humidity']) {
    plugins.add('device', kind, await sensor(kind)(kit));
  }
  for (const chip of world.chips ?? [DS18B20, DS2438]) {
    const root = await tempDir();
    await put(join(root, 'chip.yaml'), chipFile(chip));
    plugins.add(
      'hw-definition',
      chip.id,
      { meta: { label: { en: 'Chip' } }, file: './chip.yaml' },
      { forms: {}, package: '@kapsle/driver-acme', version: '1.0.0', root },
    );
  }
  for (const [path, text] of Object.entries(world.custom ?? {})) {
    await put(join(configDir, 'hw_definitions', 'custom', 'onewire', path), text);
  }
  if (world.autogen !== undefined) {
    await put(join(configDir, 'autogen-onewire.yaml'), world.autogen);
  }
  const bus = world.bus ?? new FakeOwserver();
  const endpoints: { host: string; port: number }[] = [];
  const descriptor = await describePlugin(
    plugins,
    createOnewirePlugin({
      owserver: ({ host, port }) => {
        endpoints.push({ host, port });
        return bus;
      },
    }),
  );
  const ctx = fakeContext({ plugins, configDir });
  const kv = world.kv ?? new FakeKv();
  ctx.messaging.peer(driverId('kv'), kv);
  const instance = descriptor.createInstance(ctx);
  return { ctx, bus, kv, plugins, configDir, endpoints, instance };
}

/** The driver, configured and started. */
export async function boot(world: World = {}, config: OnewireConfig = MANUAL): Promise<Built> {
  const built = await create(world);
  await built.instance.configure(config);
  await built.instance.start();
  running.push(built.instance);
  await pass(built, 0);
  return built;
}

/** Stops the driver as `main` would, so that `cleanUp` does not stop it again. */
export async function stop({ instance }: Built): Promise<void> {
  running.splice(running.indexOf(instance), 1);
  await instance.stop();
}

/** Lets `ms` pass. */
export function pass({ ctx }: Built, ms: number): Promise<void> {
  return ctx.clock.advance(millis(ms));
}

export function send(
  { ctx }: Built,
  method: 'GET' | 'CALL',
  at: string,
  payload?: Value,
): Promise<Response> {
  return ctx.messaging.request({
    address: address(driverId('self'), tail(at)),
    method,
    ...(payload === undefined ? {} : { payload }),
  });
}

/** The body of a response that has to be a success. */
export function body(res: Response): Value {
  if (!res.ok) throw new Error(`${res.error.kind}: ${res.error.detail}`);
  return res.body;
}

function list(value: Value): readonly Value[] {
  if (!Array.isArray(value)) throw new Error('not a list');
  const items: readonly Value[] = value;
  return items;
}

const field = (value: Value, key: string): string => {
  const found: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
  if (typeof found !== 'string') throw new Error(`no ${key}`);
  return found;
};

/** `CALL discover`, the candidates sorted by ROM id. */
export async function discover(built: Built): Promise<Value[]> {
  const found = list(body(await send(built, 'CALL', 'discover')));
  return [...found].sort((a, b) => field(a, 'romId').localeCompare(field(b, 'romId')));
}

/** The ids `$refs onewire.candidate` lists, sorted. */
export async function refs(built: Built, filter?: Record<string, boolean>): Promise<string[]> {
  const payload = { type: 'onewire.candidate', ...(filter === undefined ? {} : { filter }) };
  const choices = list(body(await send(built, 'CALL', '$refs', payload)));
  return choices.map((choice) => field(choice, 'id')).sort();
}

/** `CALL store`. */
export function store(built: Built, payload: Value): Promise<Response> {
  return send(built, 'CALL', 'store', payload);
}

/** `CALL remove`. */
export function remove(built: Built, romId: string): Promise<Response> {
  return send(built, 'CALL', 'remove', { romId });
}

/** `discover`, then a `store` that has to succeed for each of `payloads`. */
export async function adopt(built: Built, ...payloads: Value[]): Promise<void> {
  await discover(built);
  for (const payload of payloads) body(await store(built, payload));
}

export async function introspect(built: Built): Promise<DriverKitIntrospection> {
  const answer = body(await send(built, 'GET', '$introspect'));
  if (!isDriverKitIntrospection(answer)) throw new Error('not an introspection');
  return answer;
}

/** The bound sensor devices as `<tail> <kind>`, sorted; the driver's own methods left out. */
export async function sensors(built: Built): Promise<string[]> {
  const { devices } = await introspect(built);
  return devices
    .filter(({ kind }) => kind.startsWith('sensor.'))
    .map((device) => `${device.tail} ${device.kind}`)
    .sort();
}

/** `GET $unreachable`, sorted. */
export async function unreachable(built: Built): Promise<string[]> {
  return list(body(await send(built, 'GET', '$unreachable')))
    .map((at) => (typeof at === 'string' ? at : ''))
    .sort();
}

/** What the driver emitted on `$health` (05 §3). */
export function health({ ctx }: Built): Value[] {
  const wanted = address(driverId('self'), tail('$health'));
  return ctx.messaging.events
    .filter((event) => event.address === wanted)
    .map((event) => event.value);
}
