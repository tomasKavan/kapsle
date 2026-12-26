import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

import { secretsPath } from './secrets-path.js';

/** A stored row; `sensitive` says which of the two files holds it (10 §7). */
interface KvRow {
  readonly namespace: string;
  readonly key: string;
  readonly value: string;
  readonly sensitive: boolean;
}

interface Statements {
  readonly all: StatementSync;
  readonly upsert: StatementSync;
  readonly remove: StatementSync;
}

// `secrets` is the name the second file is attached under.
type Schema = 'main' | 'secrets';

function createPrivate(file: string): void {
  // Opening an existing database file and closing it would drop this process's locks on it.
  if (!existsSync(file)) closeSync(openSync(file, 'a', 0o600));
  chmodSync(file, 0o600);
}

function prepare(db: DatabaseSync, schema: Schema): Statements {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${schema}.kv (namespace TEXT NOT NULL, key TEXT NOT NULL, ` +
      'value TEXT NOT NULL, PRIMARY KEY (namespace, key))',
  );
  return {
    all: db.prepare(`SELECT namespace, key, value FROM ${schema}.kv`),
    upsert: db.prepare(
      `INSERT INTO ${schema}.kv (namespace, key, value) VALUES (?, ?, ?) ` +
        'ON CONFLICT (namespace, key) DO UPDATE SET value = excluded.value',
    ),
    remove: db.prepare(`DELETE FROM ${schema}.kv WHERE namespace = ? AND key = ?`),
  };
}

/** The two sqlite files of a store behind one connection (10 §6, §7). */
export class KvDatabase {
  readonly #db: DatabaseSync;
  readonly #main: Statements;
  readonly #secrets: Statements;

  private constructor(db: DatabaseSync, secretsFile: string) {
    this.#db = db;
    // Attached, so that one transaction over both files is atomic; WAL would lose that.
    db.prepare('ATTACH DATABASE ? AS secrets').run(secretsFile);
    this.#main = prepare(db, 'main');
    this.#secrets = prepare(db, 'secrets');
  }

  static open(path: string): KvDatabase {
    const secretsFile = secretsPath(path);
    mkdirSync(dirname(path), { recursive: true });
    createPrivate(path);
    createPrivate(secretsFile);
    const db = new DatabaseSync(path);
    let opened: KvDatabase | undefined;
    try {
      opened = new KvDatabase(db, secretsFile);
      return opened;
    } finally {
      if (opened === undefined) db.close();
    }
  }

  /** The rows of the main file first, then those of the secrets file. */
  all(): readonly KvRow[] {
    const read = ({ all }: Statements, sensitive: boolean): readonly KvRow[] =>
      all.all().map((row) => ({
        namespace: String(row['namespace']),
        key: String(row['key']),
        value: String(row['value']),
        sensitive,
      }));
    return [...read(this.#main, false), ...read(this.#secrets, true)];
  }

  upsert({ namespace, key, value, sensitive }: KvRow): void {
    this.#statements(sensitive).upsert.run(namespace, key, value);
  }

  remove(namespace: string, key: string, sensitive: boolean): void {
    this.#statements(sensitive).remove.run(namespace, key);
  }

  /** Runs `work` as one transaction: all of its writes, or none. */
  transaction(work: () => void): void {
    // Deferred, so that only a file that is written to gets locked.
    this.#db.exec('BEGIN');
    try {
      work();
      this.#db.exec('COMMIT');
    } finally {
      // A failed statement or COMMIT can leave the transaction open.
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
    }
  }

  close(): void {
    this.#db.close();
  }

  #statements(sensitive: boolean): Statements {
    return sensitive ? this.#secrets : this.#main;
  }
}
