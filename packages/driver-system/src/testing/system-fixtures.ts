import { readFileSync } from 'node:fs';

import { driverKit } from '@kapsle/driver-kit';
import {
  address,
  createKit,
  driverId,
  millis,
  tail,
  type Millis,
  type ModuleDescriptor,
  type ModuleInstance,
  type Response,
} from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry, type FakeContext } from '@kapsle/module-sdk/testing';

import type { SystemConfig } from '../system-config.js';
import type { FsStats, HostAddress } from '../system-host.js';
import { createSystemPlugin } from '../system-plugin.js';
import { FakeSystemHost } from './fake-system-host.js';

/** The body of a response; `driver-system` may not import `client`, which names the type. */
type Value = Extract<Response, { readonly ok: true }>['body'];

export const LOADAVG: string = '0.50 0.25 0.125 1/234 5678\n';

/** The `ram` example of 17 §4. */
export const MEMINFO =
  'MemTotal:           1000 kB\nMemFree:             100 kB\nMemAvailable:        600 kB\n';

export const MOUNTS: string = [
  '/dev/root / ext4 rw,relatime 0 0',
  'tmpfs /run tmpfs rw,nosuid 0 0',
  '/dev/mmcblk0p3 /data ext4 rw 0 0',
  '',
].join('\n');

/** The `storage` example of 17 §4. */
export const STATFS: FsStats = { bsize: 4096, blocks: 1000, bfree: 300, bavail: 250 };

export const OS_RELEASE =
  'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\nID=debian\n';

/** One entry of the dpkg status db. */
export function dpkgEntry(name: string, version: string, status = 'install ok installed'): string {
  return [
    `Package: ${name}`,
    `Status: ${status}`,
    'Architecture: all',
    `Version: ${version}`,
    'Description: a package',
    ' with a second line',
    '',
    '',
  ].join('\n');
}

export const DPKG_STATUS: string =
  dpkgEntry('bash', '5.2.15-2') + dpkgEntry('unipi-kernel', '1.80');

export const INTERFACES: Readonly<Record<'lo' | 'eth0', readonly HostAddress[]>> = {
  lo: [{ family: 'IPv4', address: '127.0.0.1', cidr: '127.0.0.1/8' }],
  eth0: [
    { family: 'IPv4', address: '192.168.1.10', cidr: '192.168.1.10/24' },
    { family: 'IPv6', address: 'fe80::1', cidr: 'fe80::1/64' },
  ],
};

export function setInterface(
  host: FakeSystemHost,
  name: string,
  mac: string,
  operstate: string,
): void {
  host.setFile(`/sys/class/net/${name}/address`, `${mac}\n`);
  host.setFile(`/sys/class/net/${name}/operstate`, `${operstate}\n`);
}

/** A host whose every source is good. */
export function goodHost(): FakeSystemHost {
  const host = new FakeSystemHost();
  host.setFile('/proc/sys/kernel/hostname', 'plc-1\n');
  host.setFile('/etc/machine-id', '0123456789abcdef0123456789abcdef\n');
  host.setFile('/etc/os-release', OS_RELEASE);
  host.setFile('/var/lib/dpkg/status', DPKG_STATUS);
  host.setFile('/proc/stat', 'cpu  1 2 3 4\nbtime 1750000000\nprocesses 42\n');
  host.setFile('/proc/loadavg', LOADAVG);
  host.setFile('/proc/meminfo', MEMINFO);
  host.setFile('/proc/mounts', MOUNTS);
  for (const mount of ['/', '/run', '/data']) host.setStatfs(mount, STATFS);
  setInterface(host, 'lo', '00:00:00:00:00:00', 'unknown');
  setInterface(host, 'eth0', 'aa:bb:cc:dd:ee:ff', 'up');
  host.setNetworkInterfaces(INTERFACES);
  return host;
}

/** A property of parsed JSON or of an imported module. */
export function member(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

export function manifest(): unknown {
  return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
}

type Factory = (kit: unknown) => object | Promise<object>;

const isFactory = (x: unknown): x is Factory => typeof x === 'function';

/** The registry the daemon would build from the `device` entries of this package (09 §3.6). */
async function deviceRegistry(): Promise<FakePluginRegistry> {
  const contributes = member(member(manifest(), 'kapsle'), 'contributes');
  const plugins = new FakePluginRegistry();
  for (const entry of Array.isArray(contributes) ? contributes : []) {
    if (member(entry, 'kind') !== 'device') continue;
    const id = String(member(entry, 'id'));
    const source = String(member(entry, 'path')).replace('./dist/', '../').replace(/\.js$/, '.ts');
    const module: unknown = await import(new URL(source, import.meta.url).href);
    const factory = member(module, String(member(entry, 'export')));
    if (!isFactory(factory)) throw new Error(`no factory of device ${id}`);
    plugins.add('device', id, await factory(createKit('device')));
  }
  return plugins;
}

/**
 * Moves the clock in steps of 100 ms until `work` ends, so that a source which does not answer
 * meets its bound.
 */
export async function within<T>(ctx: FakeContext, work: Promise<T>): Promise<T> {
  const state = { done: false };
  const tracked = work.finally(() => {
    state.done = true;
  });
  tracked.catch(() => undefined);
  for (let step = 0; step < 100; step += 1) {
    await ctx.clock.advance(millis(0));
    if (state.done) return tracked;
    await ctx.clock.advance(millis(100));
  }
  throw new Error('not done after 10 s');
}

export interface Booted {
  readonly ctx: FakeContext;
  readonly host: FakeSystemHost;
  readonly instance: ModuleInstance<SystemConfig>;
}

/** The descriptor `main` gets from the plugin of the driver. */
export async function describePlugin(
  host: FakeSystemHost = goodHost(),
  plugins: FakePluginRegistry = new FakePluginRegistry(),
): Promise<ModuleDescriptor<SystemConfig>> {
  const kit = createKit<{ readonly driverKit: typeof driverKit }>('driver', {
    hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
    plugins,
  });
  return createSystemPlugin({ host })(kit);
}

export interface Surroundings {
  /** What `ctx.daemonLogFile()` answers; without it there is no daemon log file. */
  readonly daemonLogFile?: () => string | undefined;
}

/** The driver over `host`, not yet configured. */
export async function create(
  host: FakeSystemHost = goodHost(),
  { daemonLogFile }: Surroundings = {},
): Promise<Booted> {
  const plugins = await deviceRegistry();
  const ctx = fakeContext({ plugins, ...(daemonLogFile === undefined ? {} : { daemonLogFile }) });
  const descriptor = await describePlugin(host, plugins);
  return { ctx, host, instance: descriptor.createInstance(ctx) };
}

/** The driver over `host`, configured and started. */
export async function boot(
  host: FakeSystemHost = goodHost(),
  config: SystemConfig = {},
  surroundings: Surroundings = {},
): Promise<Booted> {
  const booted = await create(host, surroundings);
  await within(booted.ctx, booted.instance.configure(config));
  await within(booted.ctx, booted.instance.start());
  return booted;
}

export async function reload(booted: Booted, config: SystemConfig): Promise<void> {
  const { ctx, instance } = booted;
  if (instance.reload === undefined) throw new Error('the driver has no reload');
  await within(ctx, instance.reload(config));
}

export function send(
  { ctx }: Booted,
  method: 'GET' | 'SET',
  at: string,
  payload?: boolean,
): Promise<Response> {
  return ctx.messaging.request({
    address: address(driverId('self'), tail(at)),
    method,
    ...(payload === undefined ? {} : { payload }),
  });
}

/** The body of a `GET` that has to succeed. */
export async function read(booted: Booted, at: string): Promise<Value> {
  const res = await send(booted, 'GET', at);
  if (!res.ok) throw new Error(`GET ${at}: ${res.error.kind}`);
  return res.body;
}

/** The error kind of a `GET`, `'ok'` when it succeeds. */
export async function outcome(booted: Booted, at: string): Promise<string> {
  const res = await send(booted, 'GET', at);
  return res.ok ? 'ok' : res.error.kind;
}

/** What was emitted on `at` so far. */
export function emitted({ ctx }: Booted, at: string): Value[] {
  const wanted = address(driverId('self'), tail(at));
  return ctx.messaging.events
    .filter((event) => event.address === wanted)
    .map((event) => event.value);
}

/** Lets everything that waits for no timer run. */
export function settle(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}

type Payload = Readonly<Record<string, string | number>>;

/** A `CALL` the caller has to move the clock for. */
export function request({ ctx }: Booted, at: string, payload?: Payload): Promise<Response> {
  return ctx.messaging.request({
    address: address(driverId('self'), tail(at)),
    method: 'CALL',
    ...(payload === undefined ? {} : { payload }),
  });
}

/** A `CALL`, with the clock moved until it answers. */
export function call(booted: Booted, at: string, payload?: Payload): Promise<Response> {
  return within(booted.ctx, request(booted, at, payload));
}

/** The body of a response that has to be a success. */
export function body(res: Response): Value {
  if (!res.ok) throw new Error(`${res.error.kind}: ${res.error.detail}`);
  return res.body;
}

/** The error kind of a response, the domain kind for a `domain-error`; `'ok'` for a success. */
export function failure(res: Response): string {
  if (res.ok) return 'ok';
  return res.error.kind === 'domain-error' ? res.error.domainErrorKind : res.error.kind;
}

export interface FakeProcess {
  readonly name?: string;
  readonly utime?: number;
  readonly stime?: number;
  /** Ticks of children, which `cpuPct` does not count. */
  readonly cutime?: number;
  readonly starttime?: number;
  /** Left out: no `VmRSS`, as a kernel thread. */
  readonly rssKb?: number;
}

/** `/proc/<pid>/stat` and `/proc/<pid>/status` as the kernel writes them. */
export function setProcess(host: FakeSystemHost, pid: number, process: FakeProcess = {}): void {
  const { name = 'init', utime = 0, stime = 0, cutime = 0, starttime = 100, rssKb } = process;
  const id = String(pid);
  // Fields 3 to 21 of proc(5), then starttime, vsize and rss.
  const fields = ['S', 1, 1, 1, 0, -1, 0, 0, 0, 0, 0, utime, stime, cutime, 0, 20, 0, 1, 0];
  const stat = [...fields, starttime, 1_000_000, 50].join(' ');
  host.setFile(`/proc/${id}/stat`, `${id} (${name}) ${stat}\n`);
  const memory = rssKb === undefined ? '' : `VmSize:\t 99999 kB\nVmRSS:\t ${String(rssKb)} kB\n`;
  host.setFile(
    `/proc/${id}/status`,
    `Name:\t${name}\nState:\tS (sleeping)\nPid:\t${id}\n${memory}Threads:\t1\n`,
  );
}

export function removeProcess(host: FakeSystemHost, pid: number): void {
  host.removeFile(`/proc/${String(pid)}/stat`);
  host.removeFile(`/proc/${String(pid)}/status`);
}

/** Lets `ms` pass. */
export function pass({ ctx }: Booted, ms: number): Promise<void> {
  const time: Millis = millis(ms);
  return ctx.clock.advance(time);
}
