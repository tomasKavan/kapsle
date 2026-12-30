import { driverKit } from '@kapsle/driver-kit';
import {
  tail,
  type InstanceContext,
  type KvOp,
  type ModuleInstance,
  type Request,
} from '@kapsle/module-sdk';

import { databasePath } from './database-path.js';
import { isValue } from './is-value.js';
import type { KvBatch, KvDelete, KvGet, KvHas, KvList, KvSet } from './kv-device-types.js';
import type { KvStoreConfig } from './kv-store-config.js';
import { KvStore } from './kv-store.js';

/** What requests wait on while the database is being swapped (10 §10). */
interface Gate {
  readonly promise: Promise<void>;
  readonly open: () => void;
}

// `Promise.withResolvers` is newer than the `lib` of this repository.
function closedGate(): Gate {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

// Never anything a caller states (10 §2).
function namespaceOf({ origin }: Request): string {
  return `${origin.instanceType}.${origin.instanceId}`;
}

function setOp(key: string, value: unknown, sensitive: boolean | undefined): KvOp {
  if (!isValue(value)) throw new Error('a `set` without a value passed its codec');
  return { op: 'set', key, value, sensitive: sensitive === true };
}

/** A running `kv-store` (10 §5). */
export class KvStoreInstance implements ModuleInstance<KvStoreConfig> {
  readonly #ctx: InstanceContext;
  #store: KvStore | undefined;
  #gate: Gate | undefined;

  constructor(ctx: InstanceContext) {
    this.#ctx = ctx;
  }

  async configure({ path }: KvStoreConfig): Promise<void> {
    this.#store = this.#open(path);
    const kit = driverKit.create(this.#ctx);
    const [get, has, set, remove, list, batch] = await Promise.all([
      kit.resolveDeviceKind<KvGet>('kv.get'),
      kit.resolveDeviceKind<KvHas>('kv.has'),
      kit.resolveDeviceKind<KvSet>('kv.set'),
      kit.resolveDeviceKind<KvDelete>('kv.delete'),
      kit.resolveDeviceKind<KvList>('kv.list'),
      kit.resolveDeviceKind<KvBatch>('kv.batch'),
    ]);

    kit.bindDevice(tail('get'), get, {
      '@': {
        onCall: ({ key }, req) =>
          this.#withStore((store) => {
            const value = store.get(namespaceOf(req), key);
            if (value !== undefined) return { ok: true, result: value };
            return {
              ok: false,
              kind: 'domain-error',
              domainErrorKind: 'key-not-found',
              detail: 'no such key',
            };
          }),
      },
    });
    kit.bindDevice(tail('has'), has, {
      '@': {
        onCall: ({ key }, req) =>
          this.#withStore((store) => ({ ok: true, result: store.has(namespaceOf(req), key) })),
      },
    });
    kit.bindDevice(tail('set'), set, {
      '@': {
        onCall: ({ key, value, sensitive }, req) =>
          this.#withStore((store) => {
            store.write(namespaceOf(req), [setOp(key, value, sensitive)]);
            return { ok: true, result: value };
          }),
      },
    });
    kit.bindDevice(tail('delete'), remove, {
      '@': {
        onCall: ({ key }, req) =>
          this.#withStore((store) => {
            store.write(namespaceOf(req), [{ op: 'delete', key }]);
            return { ok: true, result: true };
          }),
      },
    });
    kit.bindDevice(tail('list'), list, {
      '@': {
        onCall: (_, req) =>
          this.#withStore((store) => ({ ok: true, result: store.list(namespaceOf(req)) })),
      },
    });
    kit.bindDevice(tail('batch'), batch, {
      '@': {
        onCall: ({ ops }, req) =>
          this.#withStore((store) => {
            const writes = ops.map((op): KvOp =>
              op.op === 'set'
                ? setOp(op.key, op.value, op.sensitive)
                : { op: 'delete', key: op.key },
            );
            store.write(namespaceOf(req), writes);
            return { ok: true, result: true };
          }),
      },
    });
    kit.attach();
  }

  start(): Promise<void> {
    return Promise.resolve();
  }

  drain(): Promise<void> {
    return Promise.resolve();
  }

  stop(): Promise<void> {
    this.#close();
    this.#release();
    return Promise.resolve();
  }

  prepareReload(): Promise<void> {
    this.#gate ??= closedGate();
    this.#close();
    return Promise.resolve();
  }

  reload({ path }: KvStoreConfig): Promise<void> {
    // The executor runs at once, and what it throws becomes a rejection.
    return new Promise((done) => {
      this.#close();
      try {
        this.#store = this.#open(path);
      } finally {
        // Also when the file cannot be opened: waiting requests then fail instead of hanging.
        this.#release();
      }
      done();
    });
  }

  /** `use` runs with no `await` after the gate, so the store cannot be closed under it. */
  async #withStore<T>(use: (store: KvStore) => T): Promise<T> {
    // Ended by `reload` or `stop`; a swap may be armed again before a waiter resumes.
    while (this.#gate !== undefined) await this.#gate.promise;
    if (this.#store === undefined) throw new Error('the store is closed');
    return use(this.#store);
  }

  #open(path: string): KvStore {
    return KvStore.open(databasePath(path, this.#ctx.stateDir));
  }

  #close(): void {
    this.#store?.close();
    this.#store = undefined;
  }

  #release(): void {
    this.#gate?.open();
    this.#gate = undefined;
  }
}
