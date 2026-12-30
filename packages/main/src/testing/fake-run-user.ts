import type { DirectoryOwner, RunUserFs, RunUserProcess } from '../run-user.js';

/** One call of the code under test. */
export type RunUserCall =
  | { readonly kind: 'directoryOwner'; readonly path: string }
  | { readonly kind: 'initgroups'; readonly uid: number; readonly gid: number }
  | { readonly kind: 'setgid'; readonly gid: number }
  | { readonly kind: 'setuid'; readonly uid: number };

/** A process and its file system in memory. As on a real system, only root may change the user. */
export class FakeRunUser implements RunUserFs, RunUserProcess {
  #uid: number;
  readonly #calls: RunUserCall[] = [];
  readonly #owners = new Map<string, DirectoryOwner>();

  /** @param uid - the user the process is started as */
  constructor(uid = 1000) {
    this.#uid = uid;
  }

  get uid(): number {
    return this.#uid;
  }

  /** Every call, in order. */
  get calls(): readonly RunUserCall[] {
    return this.#calls;
  }

  /** Puts a directory at `path`. */
  put(path: string, owner: DirectoryOwner): void {
    this.#owners.set(path, owner);
  }

  directoryOwner(path: string): Promise<DirectoryOwner | undefined> {
    this.#calls.push({ kind: 'directoryOwner', path });
    return Promise.resolve(this.#owners.get(path));
  }

  initgroups(uid: number, gid: number): void {
    this.#requireRoot();
    this.#calls.push({ kind: 'initgroups', uid, gid });
  }

  setgid(gid: number): void {
    this.#requireRoot();
    this.#calls.push({ kind: 'setgid', gid });
  }

  setuid(uid: number): void {
    this.#requireRoot();
    this.#calls.push({ kind: 'setuid', uid });
    this.#uid = uid;
  }

  #requireRoot(): void {
    if (this.#uid !== 0) throw new Error('EPERM: only root may change the user');
  }
}
