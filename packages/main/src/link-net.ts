/** What a socket reports. */
export interface LinkSocketHandlers {
  onData(chunk: Uint8Array): void;
  /** Called once, whichever side ended the connection. */
  onClose(): void;
}

/** One connection over a Unix socket. */
export interface LinkSocket {
  /** Called once, by the owner of the socket. Nothing is reported before it. */
  start(handlers: LinkSocketHandlers): void;
  /** Does nothing on a closed socket. */
  write(data: Uint8Array): void;
  close(): void;
}

/** A bound and listening socket. */
export interface LinkServer {
  /** Stops listening and removes the socket file. Open connections stay. */
  close(): Promise<void>;
}

/** The sockets and socket files of the links (basics/03 §1.1.6). */
export interface LinkNet {
  /** Resolves `undefined` when nothing listens at `path`. */
  connect(path: string): Promise<LinkSocket | undefined>;
  /** Rejects when the path cannot be bound, also when a file is already there. */
  listen(path: string, onConnection: (socket: LinkSocket) => void): Promise<LinkServer>;
  /** Removes the file at `path`. Does nothing when there is none. */
  remove(path: string): Promise<void>;
  /** Creates a directory, open to its owner only. Does nothing when it exists. */
  makeDir(path: string): Promise<void>;
}

/** What the two ends of a link need from outside. */
export interface LinkDeps {
  /** Default: real Unix sockets. */
  readonly net?: LinkNet;
}
