import { dirname } from 'node:path';

import type { LinkConnectResult, LinkNet, LinkServer, LinkSocket } from '../link-net.js';
import { FakeLinkSocket } from './fake-link-socket.js';

/** One call of the code under test. */
export interface LinkNetCall {
  readonly kind: 'connect' | 'listen' | 'remove' | 'makeDir';
  readonly path: string;
}

/** The two ends of one connection of a joined `FakeLinkNet`. */
export interface JoinedLink {
  readonly path: string;
  readonly connecting: FakeLinkSocket;
  readonly accepting: FakeLinkSocket;
}

/**
 * A scripted `LinkNet`. The test plays the other end of a link, with `dial` against a listener and
 * `serve` for a connector. With `joined`, `connect` to a listening path reaches that listener, so
 * two pieces of code under test talk to each other.
 */
export class FakeLinkNet implements LinkNet {
  readonly #calls: LinkNetCall[] = [];
  readonly #sockets: FakeLinkSocket[] = [];
  readonly #directories = new Set<string>();
  readonly #files = new Set<string>();
  readonly #served = new Set<string>();
  readonly #listeners = new Map<string, (socket: LinkSocket) => void>();
  readonly #refused = new Map<string, string>();
  readonly #errorListeners = new Map<string, (detail: string) => void>();
  readonly #links: JoinedLink[] = [];
  readonly #joined: boolean;

  constructor(options: { readonly joined?: boolean } = {}) {
    this.#joined = options.joined ?? false;
  }

  /** Every connection that `connect` joined to a listener, in order. */
  get links(): readonly JoinedLink[] {
    return this.#links;
  }

  /** Every call, in order. */
  get calls(): readonly LinkNetCall[] {
    return this.#calls;
  }

  /** Every end of a connection, made by `connect` or `dial`, in order. */
  get sockets(): readonly FakeLinkSocket[] {
    return this.#sockets;
  }

  connect(path: string): Promise<LinkConnectResult> {
    this.#calls.push({ kind: 'connect', path });
    const refusal = this.#refused.get(path);
    if (refusal !== undefined) return Promise.resolve({ ok: false, detail: refusal });
    const onConnection = this.#joined ? this.#listeners.get(path) : undefined;
    if (onConnection !== undefined) {
      const connecting = this.#open(path);
      const accepting = this.#open(path);
      connecting.join(accepting);
      this.#links.push({ path, connecting, accepting });
      onConnection(accepting);
      return Promise.resolve({ ok: true, socket: connecting });
    }
    return Promise.resolve(
      this.#served.has(path)
        ? { ok: true, socket: this.#open(path) }
        : { ok: false, detail: `connect ENOENT ${path}` },
    );
  }

  listen(
    path: string,
    onConnection: (socket: LinkSocket) => void,
    onError?: (detail: string) => void,
  ): Promise<LinkServer> {
    this.#calls.push({ kind: 'listen', path });
    if (!this.#directories.has(dirname(path))) {
      return Promise.reject(new Error(`no such directory: ${dirname(path)}`));
    }
    if (this.#files.has(path)) return Promise.reject(new Error(`address in use: ${path}`));
    this.#files.add(path);
    this.#listeners.set(path, onConnection);
    if (onError !== undefined) this.#errorListeners.set(path, onError);
    return Promise.resolve({
      close: () => {
        if (this.#listeners.get(path) === onConnection) {
          this.#listeners.delete(path);
          this.#errorListeners.delete(path);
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
    this.#refused.delete(path);
    this.#served.add(path);
  }

  /** From now on `connect` to `path` fails with `detail`, until `serve`. */
  refuse(path: string, detail: string): void {
    this.#refused.set(path, detail);
  }

  /**
   * The listener at `path` cannot take a connection.
   *
   * @throws Error when no listener there asked to hear of it
   */
  failAccept(path: string, detail: string): void {
    const onError = this.#errorListeners.get(path);
    if (onError === undefined) throw new Error(`no error listener at ${path}`);
    onError(detail);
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
