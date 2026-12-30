// What the tests of this package start from: the plugin on a fake context, hosted as `main` does it
// (createInstance, configure, start), and direct access to its database files (10 §6).
import { mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { driverKit } from '@kapsle/driver-kit';
import {
  apiId,
  createKit,
  driverId,
  parseAddress,
  tail,
  address,
  kvClient,
  type Address,
  type KvClient,
  type ModuleDescriptor,
  type ModuleInstance,
  type Plugin,
  type Request,
  type Response,
  type Value,
} from '@kapsle/module-sdk';
import {
  fakeContext,
  FakeMessaging,
  FakePluginRegistry,
  type FakeContext,
} from '@kapsle/module-sdk/testing';

import type { KvStoreConfig } from '../kv-store-config.js';
import { kvStorePlugin } from '../kv-store-plugin.js';

type Handler = (req: Request) => Promise<Response>;

interface Contribution {
  readonly kind: string;
  readonly id: string;
  readonly path: string;
  readonly export: string;
}

function isManifest(x: unknown): x is { kapsle: { contributes: readonly Contribution[] } } {
  return typeof x === 'object' && x !== null && 'kapsle' in x;
}

function isFactory(x: unknown): x is Plugin<object> {
  return typeof x === 'function';
}

/** The device kinds the package's manifest contributes, loaded from source. */
async function deviceKinds(): Promise<FakePluginRegistry> {
  const root = new URL('../../', import.meta.url);
  const manifest: unknown = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  if (!isManifest(manifest)) throw new Error('package.json has no kapsle.contributes');
  const plugins = new FakePluginRegistry();
  for (const entry of manifest.kapsle.contributes) {
    if (entry.kind !== 'device') continue;
    const source = entry.path.replace('./dist/', 'src/').replace(/\.js$/, '.ts');
    const loaded: unknown = await import(new URL(source, root).pathname);
    if (typeof loaded !== 'object' || loaded === null) throw new Error(`${source}: no module`);
    const factory: unknown = Reflect.get(loaded, entry.export);
    if (!isFactory(factory)) throw new Error(`${source} exports no ${entry.export}`);
    plugins.add('device', entry.id, await factory(createKit('device')));
  }
  return plugins;
}

/** The plugin's descriptor, built with the kit of its kind. */
export async function describeStore(
  plugins: FakePluginRegistry = new FakePluginRegistry(),
): Promise<ModuleDescriptor<KvStoreConfig>> {
  const kit = createKit<{ readonly driverKit: typeof driverKit }>('driver', {
    hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
    plugins,
  });
  return kvStorePlugin(kit);
}

function isHandlerAddress(value: string): value is Address {
  return value.length > 0;
}

/** One module linked to the store as `kv`. */
export interface Caller {
  readonly messaging: FakeMessaging;
  readonly client: KvClient;
  /** A request of one of the six methods, to see the whole answer. */
  ask(method: string, args?: Value): Promise<Response>;
}

/** A started `kv-store` instance. */
export class Store {
  readonly #handler: () => Handler;

  constructor(
    readonly ctx: FakeContext,
    readonly instance: ModuleInstance<KvStoreConfig>,
    handler: () => Handler,
  ) {
    this.#handler = handler;
  }

  /** A module whose requests carry the origin `type` / `id` (05 §2). */
  caller(type: 'driver' | 'api' = 'driver', id = 'x'): Caller {
    const messaging = new FakeMessaging(this.ctx.clock, driverId(id));
    const kv = driverId('kv');
    messaging.peer(kv, (req) => {
      const at: string = parseAddress(req.address).tail;
      if (!isHandlerAddress(at)) throw new Error('an empty tail');
      const instanceId = type === 'api' ? apiId(id) : driverId(id);
      return this.#handler()({ ...req, address: at, origin: { instanceId, instanceType: type } });
    });
    return {
      messaging,
      client: kvClient(messaging),
      ask: async (method, args) => messaging.call(address(kv, tail(method)), args),
    };
  }

  /** A path change, as the runner makes it (02 §7.1): the first half. */
  async prepareReload(next: KvStoreConfig): Promise<void> {
    if (this.instance.prepareReload === undefined) throw new Error('no prepareReload');
    await this.instance.prepareReload(next);
  }

  async reload(next: KvStoreConfig): Promise<void> {
    if (this.instance.reload === undefined) throw new Error('no reload');
    await this.instance.reload(next);
  }

  async stop(): Promise<void> {
    await this.instance.drain();
    await this.instance.stop();
  }
}

/** A row of a database file, its value parsed. */
export interface Row {
  readonly namespace: string;
  readonly key: string;
  readonly value: unknown;
}

/** The second file of 10 §7: `path` with `.db` replaced by `.secrets.db`. */
export function secretsPath(path: string): string {
  return path.replace(/\.db$/, '.secrets.db');
}

/** A connection of the test's own, closed again after `use`. */
function withDb<T>(path: string, use: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    return use(db);
  } finally {
    db.close();
  }
}

/** What a database file holds. */
export function rows(path: string): readonly Row[] {
  return withDb(path, (db) =>
    db
      .prepare('SELECT namespace, key, value FROM kv ORDER BY namespace, key')
      .all()
      .map((row) => {
        const value: unknown = JSON.parse(String(row['value']));
        return { namespace: String(row['namespace']), key: String(row['key']), value };
      }),
  );
}

/** Writes a file of the schema of 10 §6 before a store opens it. */
export function seed(path: string, entries: readonly Row[]): void {
  withDb(path, (db) => {
    db.exec(
      'CREATE TABLE IF NOT EXISTS kv (namespace TEXT NOT NULL, key TEXT NOT NULL, ' +
        'value TEXT NOT NULL, PRIMARY KEY (namespace, key)); BEGIN',
    );
    const insert = db.prepare('INSERT INTO kv (namespace, key, value) VALUES (?, ?, ?)');
    for (const { namespace, key, value } of entries) {
      insert.run(namespace, key, JSON.stringify(value));
    }
    db.exec('COMMIT');
  });
}

/** Makes every write of `key` to this file fail, whatever else the same transaction writes. */
export function failWritesOf(path: string, key: 'boom'): void {
  withDb(path, (db) => {
    db.exec(
      `CREATE TRIGGER fail_insert BEFORE INSERT ON kv WHEN NEW.key = '${key}' ` +
        "BEGIN SELECT RAISE(ABORT, 'forced'); END",
    );
  });
}

/** Locks the file for every other connection; returns the function that unlocks it. */
export function lock(path: string): () => void {
  const db = new DatabaseSync(path);
  db.exec('BEGIN EXCLUSIVE');
  return () => {
    db.exec('ROLLBACK');
    db.close();
  };
}

/** The files this process holds open (Linux). */
export function openFiles(): readonly string[] {
  return readdirSync('/proc/self/fd').flatMap((fd) => {
    try {
      return [readlinkSync(`/proc/self/fd/${fd}`)];
    } catch {
      // The descriptor of the listing itself is gone by now.
      return [];
    }
  });
}

/** A temp directory and the stores started in it. */
export class TestEnv {
  readonly dir: string = mkdtempSync(join(tmpdir(), 'kapsle-kv-'));
  /** The database file a store opens unless told otherwise. */
  readonly path: string = join(this.dir, 'kv.db');
  /** `ctx.stateDir` of every store; nothing creates it before a driver or a test does. */
  readonly stateDir: string = join(this.dir, 'state');
  readonly #running = new Set<Store>();

  async start(config: KvStoreConfig = { path: this.path }): Promise<Store> {
    const plugins = await deviceKinds();
    const { stateDir } = this;
    const ctx = fakeContext({ plugins, id: driverId('kv'), type: 'kv-store', stateDir });
    let registered: Handler | undefined;
    const register = ctx.messaging.onRequest.bind(ctx.messaging);
    ctx.messaging.onRequest = (handler) => {
      registered = handler;
      register(handler);
    };
    const instance = (await describeStore(plugins)).createInstance(ctx);
    await instance.configure(config);
    await instance.start();
    const store = new Store(ctx, instance, () => {
      if (registered === undefined) throw new Error('the driver registered no onRequest');
      return registered;
    });
    this.#running.add(store);
    return store;
  }

  async stop(store: Store): Promise<void> {
    this.#running.delete(store);
    await store.stop();
  }

  /** Stops what still runs and removes the directory. */
  async close(): Promise<void> {
    try {
      for (const store of [...this.#running]) await this.stop(store);
    } finally {
      rmSync(this.dir, { recursive: true, force: true });
    }
  }
}
