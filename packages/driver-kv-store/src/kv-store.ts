import { RejectedPayload } from '@kapsle/driver-kit';
import type { KvOp, Value } from '@kapsle/module-sdk';

import { isValue } from './is-value.js';
import { KvDatabase } from './kv-database.js';

// The limits of 10 §3.
const MAX_VALUE_BYTES = 256 * 1024;
const MAX_KEYS = 10_000;

interface Entry {
  readonly value: Value;
  readonly sensitive: boolean;
}

/** What one write leaves of a key: `undefined` for a deleted one. */
type Change = (Entry & { readonly text: string }) | undefined;

type Mirror = Map<string, Map<string, Entry>>;

function parseStored(text: string): Value {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    // The parser's message quotes the text, which may be a secret.
    throw new Error('the database holds a value that is not JSON');
  }
  if (!isValue(data)) throw new Error('the database holds a value that is not JSON');
  return data;
}

// sqlite stores UTF-8: a lone surrogate would come back as another key than the mirror has.
function isStorable(key: string): boolean {
  return Buffer.from(key).toString() === key;
}

function change(op: KvOp): Change {
  if (op.op === 'delete') return undefined;
  if (!isStorable(op.key)) throw new RejectedPayload('a key is not well-formed Unicode');
  const text = JSON.stringify(op.value);
  if (Buffer.byteLength(text) > MAX_VALUE_BYTES) {
    throw new RejectedPayload('a value is larger than 256 KiB');
  }
  // Parsed back, so that the mirror holds exactly what a reload would read.
  return { text, value: parseStored(text), sensitive: op.sensitive === true };
}

function keysOf(mirror: Mirror, namespace: string): Map<string, Entry> {
  let keys = mirror.get(namespace);
  if (keys === undefined) {
    keys = new Map();
    mirror.set(namespace, keys);
  }
  return keys;
}

function hydrate(database: KvDatabase): Mirror {
  const mirror: Mirror = new Map();
  for (const { namespace, key, value, sensitive } of database.all()) {
    const keys = keysOf(mirror, namespace);
    // In both files only if edited from outside; the stale row would return after a delete.
    if (keys.has(key)) database.remove(namespace, key, false);
    keys.set(key, { value: parseStored(value), sensitive });
  }
  return mirror;
}

/** The database and its in-memory mirror; namespaces share nothing (10 §8, §9). */
export class KvStore {
  readonly #database: KvDatabase;
  readonly #mirror: Mirror;

  private constructor(database: KvDatabase, mirror: Mirror) {
    this.#database = database;
    this.#mirror = mirror;
  }

  static open(path: string): KvStore {
    const database = KvDatabase.open(path);
    let store: KvStore | undefined;
    try {
      store = new KvStore(database, hydrate(database));
      return store;
    } finally {
      if (store === undefined) database.close();
    }
  }

  get(namespace: string, key: string): Value | undefined {
    return this.#mirror.get(namespace)?.get(key)?.value;
  }

  has(namespace: string, key: string): boolean {
    return this.#mirror.get(namespace)?.has(key) ?? false;
  }

  list(namespace: string): readonly string[] {
    return [...(this.#mirror.get(namespace)?.keys() ?? [])];
  }

  /**
   * Applies `ops` in order, all or none, to disk and then to the mirror.
   *
   * @throws RejectedPayload when a limit of 10 §3 would be passed; nothing is written then
   */
  write(namespace: string, ops: readonly KvOp[]): void {
    const changes = new Map(ops.map((op) => [op.key, change(op)]));
    const stored = this.#mirror.get(namespace);

    let added = 0;
    for (const [key, next] of changes) {
      added += Number(next !== undefined) - Number(stored?.has(key) ?? false);
      // Deleting a missing key writes nothing.
      if (next === undefined && stored?.has(key) !== true) changes.delete(key);
    }
    if (added > 0 && (stored?.size ?? 0) + added > MAX_KEYS) {
      throw new RejectedPayload('a namespace holds at most 10 000 keys');
    }
    if (changes.size === 0) return;

    this.#database.transaction(() => {
      for (const [key, next] of changes) {
        const sensitive = stored?.get(key)?.sensitive;
        if (sensitive !== undefined && sensitive !== next?.sensitive) {
          this.#database.remove(namespace, key, sensitive);
        }
        if (next !== undefined) {
          this.#database.upsert({
            namespace,
            key,
            value: next.text,
            sensitive: next.sensitive,
          });
        }
      }
    });

    const keys = keysOf(this.#mirror, namespace);
    for (const [key, next] of changes) {
      if (next === undefined) keys.delete(key);
      else keys.set(key, { value: next.value, sensitive: next.sensitive });
    }
  }

  close(): void {
    this.#database.close();
  }
}
