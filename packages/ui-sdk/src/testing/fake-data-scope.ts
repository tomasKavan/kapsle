import type { Value } from '@kapsle/client';

import type { DataScope } from '../data-scope.js';

/** A `DataScope` in memory. */
export class FakeDataScope implements DataScope {
  readonly #values = new Map<string, Value>();

  get(key: string): Promise<Value | undefined> {
    return Promise.resolve(this.#values.get(key));
  }

  set(key: string, value: Value): Promise<void> {
    // a SET of `null` removes the key (34-02-03 §10)
    if (value === null) this.#values.delete(key);
    else this.#values.set(key, value);
    return Promise.resolve();
  }

  remove(key: string): Promise<void> {
    this.#values.delete(key);
    return Promise.resolve();
  }

  list(prefix = ''): Promise<readonly string[]> {
    return Promise.resolve([...this.#values.keys()].filter((key) => key.startsWith(prefix)));
  }
}
