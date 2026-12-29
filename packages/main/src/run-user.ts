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
export function takeRunUser(
  options: { readonly mode: RuntimeMode; readonly stateDir: string },
  deps?: RunUserDeps,
): Promise<RunUserResult> {
  return Promise.reject(new Error('NotImplemented: takeRunUser', { cause: [options, deps] }));
}
