import type { DirectoriesFs } from '../directories.js';

/** A `DirectoriesFs` in memory. Nothing is there until `put` or `deny`. */
export class FakeDirectoriesFs implements DirectoriesFs {
  readonly #looked: string[] = [];
  readonly #entries = new Map<string, 'present' | 'denied'>();

  /** Every path looked at, in order. */
  get looked(): readonly string[] {
    return this.#looked;
  }

  /** Puts something at `path`. */
  put(path: string): void {
    this.#entries.set(path, 'present');
  }

  /** The user may not look at `path`. */
  deny(path: string): void {
    this.#entries.set(path, 'denied');
  }

  look(path: string): Promise<'present' | 'missing' | 'denied'> {
    this.#looked.push(path);
    return Promise.resolve(this.#entries.get(path) ?? 'missing');
  }
}
