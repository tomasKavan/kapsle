import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';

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
export async function createE2eContext(): Promise<E2eContext> {
  // Not `os.tmpdir()`: it can be too long for a socket path (basics/01 §3.2).
  const root = await mkdtemp('/tmp/kapsle-e2e-');
  const makeDir = async (name: string): Promise<string> => {
    const dir = path.join(root, name);
    // 0700: a daemon refuses a runtime directory that is open to others (basics/01 §3.2).
    await mkdir(dir, { mode: 0o700 });
    return dir;
  };

  return {
    dir: await makeDir('files'),
    env: {
      KAPSLE_HOME: await makeDir('home'),
      KAPSLE_RUNTIME_DIR: await makeDir('run'),
    },
    dispose: () => rm(root, { recursive: true, force: true }),
  };
}
