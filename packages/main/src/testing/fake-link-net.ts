import { dirname } from 'node:path';

import type { LinkNet, LinkServer, LinkSocket } from '../link-net.js';
import { FakeLinkSocket } from './fake-link-socket.js';

/** One call of the code under test. */
export interface LinkNetCall {
  readonly kind: 'connect' | 'listen' | 'remove' | 'makeDir';
  readonly path: string;
}

/**
 * A scripted `LinkNet`. The two sides of a link are not joined: the test plays the other end, with
 * `dial` against a listener and `serve` for a connector.
 */
export class FakeLinkNet implements LinkNet {
  readonly #calls: LinkNetCall[] = [];
  readonly #sockets: FakeLinkSocket[] = [];
  readonly #directories = new Set<string>();
  readonly #files = new Set<string>();
  readonly #served = new Set<string>();
  readonly #listeners = new Map<string, (socket: LinkSocket) => void>();

  /** Every call, in order. */
  get calls(): readonly LinkNetCall[] {
    return this.#calls;
  }

  /** Every connection made, by `connect` or `dial`, in order. */
  get sockets(): readonly FakeLinkSocket[] {
    return this.#sockets;
  }

  connect(path: string): Promise<LinkSocket | undefined> {
    this.#calls.push({ kind: 'connect', path });
    return Promise.resolve(this.#served.has(path) ? this.#open(path) : undefined);
  }

  listen(path: string, onConnection: (socket: LinkSocket) => void): Promise<LinkServer> {
    this.#calls.push({ kind: 'listen', path });
    if (!this.#directories.has(dirname(path))) {
      return Promise.reject(new Error(`no such directory: ${dirname(path)}`));
    }
    if (this.#files.has(path)) return Promise.reject(new Error(`address in use: ${path}`));
    this.#files.add(path);
    this.#listeners.set(path, onConnection);
    return Promise.resolve({
      close: () => {
        if (this.#listeners.get(path) === onConnection) {
          this.#listeners.delete(path);
          this.#files.delete(path);
        }
        return Promise.resolve();
      },
    });
  }

  remove(path: string): Promise<void> {
    this.#calls.push({ kind: 'remove', path });
    this.#files.delete(path);
    return Promise.resolve();
  }

  makeDir(path: string): Promise<void> {
    this.#calls.push({ kind: 'makeDir', path });
    this.#directories.add(path);
    return Promise.resolve();
  }

  /**
   * The test connects to the listener at `path`.
   *
   * @throws Error when nothing listens there
   */
  dial(path: string): FakeLinkSocket {
    const onConnection = this.#listeners.get(path);
    if (onConnection === undefined) throw new Error(`nothing listens at ${path}`);
    const socket = this.#open(path);
    onConnection(socket);
    return socket;
  }

  /** From now on `connect` to `path` succeeds. */
  serve(path: string): void {
    this.#served.add(path);
  }

  /** Ends `serve` and drops the open connections of `path`. */
  shutdown(path: string): void {
    this.#served.delete(path);
    for (const socket of this.#sockets) if (socket.path === path) socket.drop();
  }

  /** A socket file nobody listens on, as a killed process leaves it. */
  leaveSocketFile(path: string): void {
    this.#directories.add(dirname(path));
    this.#files.add(path);
  }

  #open(path: string): FakeLinkSocket {
    const socket = new FakeLinkSocket(path);
    this.#sockets.push(socket);
    return socket;
  }
}
