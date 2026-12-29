import { stat } from 'node:fs/promises';

import type { RuntimeMode } from './runtime-dir.js';

/** Who owns a directory. */
export interface DirectoryOwner {
  readonly uid: number;
  readonly gid: number;
}

/** The file system `takeRunUser` looks at (basics/03 §1.1.6). */
export interface RunUserFs {
  /** `undefined` when no directory is at `path`. */
  directoryOwner(path: string): Promise<DirectoryOwner | undefined>;
}

/** The user of the process, and how it is changed (basics/03 §1.1.6). */
export interface RunUserProcess {
  /** The user the process runs as now. */
  readonly uid: number;
  /** Replaces the supplementary groups with those of user `uid`, and `gid`. */
  initgroups(uid: number, gid: number): void;
  setgid(gid: number): void;
  setuid(uid: number): void;
}

/** What `takeRunUser` needs from outside. */
export interface RunUserDeps {
  /** Default: the real file system. */
  readonly fs?: RunUserFs;
  /** Default: this process. */
  readonly process?: RunUserProcess;
}

/** The user the command now runs as, or why it must not run. */
export type RunUserResult =
  | { readonly ok: true; readonly uid: number }
  | { readonly ok: false; readonly kind: 'no-state-dir'; readonly path: string }
  | {
      readonly ok: false;
      readonly kind: 'other-user';
      readonly path: string;
      /** The user who owns `path`. */
      readonly owner: number;
    };

/**
 * The user of basics/01 §3.4. In service mode the command runs as the owner of `stateDir`: root
 * switches to that user, another user or a missing directory is refused. In user mode nothing
 * changes.
 */
export async function takeRunUser(
  options: { readonly mode: RuntimeMode; readonly stateDir: string },
  deps: RunUserDeps = {},
): Promise<RunUserResult> {
  const user = deps.process ?? realProcess;
  if (options.mode === 'user') return { ok: true, uid: user.uid };

  const path = options.stateDir;
  const owner = await (deps.fs ?? realFs).directoryOwner(path);
  if (owner === undefined) return { ok: false, kind: 'no-state-dir', path };
  if (user.uid === owner.uid) return { ok: true, uid: owner.uid };
  if (user.uid !== 0) return { ok: false, kind: 'other-user', path, owner: owner.uid };

  // Groups first: after `setuid` the process may change neither.
  user.initgroups(owner.uid, owner.gid);
  user.setgid(owner.gid);
  user.setuid(owner.uid);
  return { ok: true, uid: owner.uid };
}

const realFs: RunUserFs = {
  async directoryOwner(path) {
    try {
      const stats = await stat(path);
      return stats.isDirectory() ? { uid: stats.uid, gid: stats.gid } : undefined;
    } catch (error) {
      if (error instanceof Error && 'code' in error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
      }
      throw error;
    }
  },
};

// `@types/node` leaves `initgroups` out, so `process` is read through this.
const posixProcess: {
  readonly getuid?: () => number;
  readonly initgroups?: (user: number, extraGroup: number) => void;
  readonly setgid?: (id: number) => void;
  readonly setuid?: (id: number) => void;
} = process;

const realProcess: RunUserProcess = {
  get uid() {
    return posix(posixProcess.getuid?.bind(process))();
  },
  initgroups(uid, gid) {
    posix(posixProcess.initgroups?.bind(process))(uid, gid);
  },
  setgid(gid) {
    posix(posixProcess.setgid?.bind(process))(gid);
  },
  setuid(uid) {
    posix(posixProcess.setuid?.bind(process))(uid);
  },
};

/** Node leaves the user functions out on Windows. */
function posix<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('kapsle needs a POSIX system');
  return value;
}
