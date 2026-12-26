/** The body of a `kv-store` entry (10 §6). */
export interface KvStoreConfig {
  /** The database file; only `kv` may leave it out (02 §5). */
  readonly path: string;
}
