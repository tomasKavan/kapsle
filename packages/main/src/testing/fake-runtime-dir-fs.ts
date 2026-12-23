import type { PathStat, RuntimeDirFs } from '../runtime-dir.js';

/** One call of the code under test. */
export type RuntimeDirFsCall =
  | { readonly kind: 'makeDir'; readonly path: string; readonly mode: number }
  | { readonly kind: 'stat'; readonly path: string };

/** A `RuntimeDirFs` in memory, with owner and permission bits. */
export class FakeRuntimeDirFs implements RuntimeDirFs {
  /** The user who owns what `makeDir` creates. */
  readonly uid: number;
  readonly #calls: RuntimeDirFsCall[] = [];
  readonly #entries = new Map<string, PathStat>();

  constructor(uid = 1000) {
    this.uid = uid;
  }

  /** Every call, in order. */
  get calls(): readonly RuntimeDirFsCall[] {
    return this.#calls;
  }

  /** Puts something at `path`. */
  put(path: string, stat: PathStat): void {
    this.#entries.set(path, stat);
  }

  /** What is at `path`, without a call in the log. */
  entry(path: string): PathStat | undefined {
    return this.#entries.get(path);
  }

  makeDir(path: string, mode: number): Promise<void> {
    this.#calls.push({ kind: 'makeDir', path, mode });
    if (!this.#entries.has(path)) {
      this.#entries.set(path, { kind: 'directory', uid: this.uid, mode });
    }
    return Promise.resolve();
  }

  stat(path: string): Promise<PathStat> {
    this.#calls.push({ kind: 'stat', path });
    const stat = this.#entries.get(path);
    return stat === undefined
      ? Promise.reject(new Error(`no such file: ${path}`))
      : Promise.resolve(stat);
  }
}
