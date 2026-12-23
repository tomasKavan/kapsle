/** Service mode or user mode (basics/01 §3.2). */
export type RuntimeMode = 'service' | 'user';

/** What a path is. `mode` holds the permission bits only. */
export interface PathStat {
  readonly kind: 'directory' | 'other';
  readonly uid: number;
  readonly mode: number;
}

/** The file system `prepareRuntimeDir` works on (basics/03 §1.1.6). */
export interface RuntimeDirFs {
  /** Creates a directory with `mode`. Does nothing when the path already exists. */
  makeDir(path: string, mode: number): Promise<void>;
  /** A symlink is not followed: it is `other`. Rejects when nothing is there. */
  stat(path: string): Promise<PathStat>;
}

/** What `prepareRuntimeDir` needs from outside. */
export interface RuntimeDirDeps {
  /** Default: the real file system. */
  readonly fs?: RuntimeDirFs;
  /** The user the daemon runs as. Default: of this process. */
  readonly uid?: number;
}

/** Options of `prepareRuntimeDir`. */
export interface RuntimeDirOptions {
  readonly mode: RuntimeMode;
  /** The value of `KAPSLE_RUNTIME_DIR`. Empty counts as not set. */
  readonly override?: string;
}

/** The runtime directory, or why the daemon must not start with it. */
export type RuntimeDirResult =
  | { readonly ok: true; readonly path: string }
  | {
      readonly ok: false;
      readonly path: string;
      readonly kind: 'not-a-directory' | 'other-owner' | 'open-to-others';
    };

/**
 * The runtime directory (basics/01 §3.2). In user mode it is created with `0700` when missing, and
 * refused when it belongs to another user or is open to others; this holds for an override too. In
 * service mode nothing is created or checked: systemd owns the directory.
 */
export function prepareRuntimeDir(
  options: RuntimeDirOptions,
  deps?: RuntimeDirDeps,
): Promise<RuntimeDirResult> {
  return Promise.reject(new Error('NotImplemented', { cause: [options, deps] }));
}
