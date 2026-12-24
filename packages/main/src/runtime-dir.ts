import { lstat, mkdir } from 'node:fs/promises';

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
export async function prepareRuntimeDir(
  options: RuntimeDirOptions,
  deps: RuntimeDirDeps = {},
): Promise<RuntimeDirResult> {
  const override = options.override === '' ? undefined : options.override;
  if (options.mode === 'service') return { ok: true, path: override ?? '/run/kapsle' };

  const fs = deps.fs ?? realFs;
  const uid = deps.uid ?? processUid();
  const path = override ?? `/tmp/kapsle-${String(uid)}`;
  await fs.makeDir(path, 0o700);
  // Checked after creating, so a directory someone else made first is refused too.
  const stat = await fs.stat(path);
  if (stat.kind !== 'directory') return { ok: false, path, kind: 'not-a-directory' };
  if (stat.uid !== uid) return { ok: false, path, kind: 'other-owner' };
  if ((stat.mode & 0o077) !== 0) return { ok: false, path, kind: 'open-to-others' };
  return { ok: true, path };
}

const realFs: RuntimeDirFs = {
  async makeDir(path, mode) {
    try {
      await mkdir(path, { mode });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return;
      throw error;
    }
  },
  async stat(path) {
    // lstat: a symlink planted in /tmp must not pass as the directory it points to.
    const stats = await lstat(path);
    return {
      kind: stats.isDirectory() ? 'directory' : 'other',
      uid: stats.uid,
      mode: stats.mode & 0o777,
    };
  },
};

function processUid(): number {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error('process.getuid is missing: kapsle needs a POSIX system');
  return uid;
}
