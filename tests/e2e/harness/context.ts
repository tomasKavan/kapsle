/** The directories one test's daemons live in (basics/01 §3.2). */
export interface E2eContext {
  /** A temp directory for the test's own files. */
  readonly dir: string;
  /** For the environment of a daemon. The test process's own environment is not changed. */
  readonly env: {
    readonly KAPSLE_HOME: string;
    /** Short: a socket path is limited to about 100 bytes. */
    readonly KAPSLE_RUNTIME_DIR: string;
  };
  /** Removes every directory of this context, with what is in them. */
  dispose(): Promise<void>;
}

/** Makes a context whose directories exist and are shared with no other context. */
export function createE2eContext(): Promise<E2eContext> {
  throw new Error('NotImplemented');
}
