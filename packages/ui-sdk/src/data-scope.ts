import type { Value } from '@kapsle/client';

/** Stored data of one module. Keys are relative: the host adds the prefix (34-02-03 §10). */
export interface DataScope {
  /** `undefined` when the key is missing. */
  get(key: string): Promise<Value | undefined>;
  set(key: string, value: Value): Promise<void>;
  remove(key: string): Promise<void>;
  /** The module's own keys; with `prefix`, only those that start with it. */
  list(prefix?: string): Promise<readonly string[]>;
}
