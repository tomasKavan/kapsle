/** An answer of the host. A source that cannot be read is a value, never a `throw`. */
export type HostResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly kind: 'unreadable'; readonly detail: string };

/** The sizes `fs.statfs` gives, counted in blocks of `bsize` bytes. */
export interface FsStats {
  readonly bsize: number;
  readonly blocks: number;
  readonly bfree: number;
  readonly bavail: number;
}

/** The part of one `os.networkInterfaces()` address the driver reads. */
export interface HostAddress {
  readonly family: string;
  readonly address: string;
  readonly cidr: string | null;
}

/**
 * Everything the driver asks the host (17 §1). No call bounds its own time: the driver does, on its
 * clock.
 */
export interface SystemHost {
  /** At most `maxBytes` from the start of the file, so a longer one is never read whole. */
  readFile(path: string, maxBytes: number): Promise<HostResult<Uint8Array>>;
  /** The names of the entries of a directory. */
  readDir(path: string): Promise<HostResult<readonly string[]>>;
  statfs(path: string): Promise<HostResult<FsStats>>;
  /** By interface name. */
  networkInterfaces(): HostResult<Readonly<Record<string, readonly HostAddress[]>>>;
}
