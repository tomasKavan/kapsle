import type { Environment } from './environment.js';
import type { RuntimeMode } from './runtime-dir.js';

/** The file system `chooseDirectories` looks at (basics/03 §1.1.6). */
export interface DirectoriesFs {
  /** Whether something is at `path`; `denied` when the user may not look there. */
  look(path: string): Promise<'present' | 'missing' | 'denied'>;
}

/** What the directories depend on. */
export interface DirectoriesInput {
  /** `KAPSLE_HOME`, `KAPSLE_CONFIG_DIR` and `KAPSLE_STATE_DIR` are read. */
  readonly env: Environment;
  /** `darwin` takes the macOS directories, any other the Linux ones. */
  readonly platform: NodeJS.Platform;
  /** The home directory of the user. */
  readonly homeDir: string;
  /** Where `kapsle` is installed: the directory of its `package.json`. Counts in user mode. */
  readonly packageRoot: string;
}

/** The mode and the directories of basics/01 §3.2. The runtime directory is `prepareRuntimeDir`'s. */
export interface Directories {
  readonly mode: RuntimeMode;
  readonly configDir: string;
  readonly stateDir: string;
  /** `kapsle`'s own `node_modules` (04 §9.1). */
  readonly builtInRoot: string;
  /** Left out in user mode. */
  readonly systemRoot?: string;
}

/**
 * Chooses the mode and the directories (basics/01 §3.2). Service mode when
 * `/etc/kapsle/config.yaml` exists or may not be looked at.
 *
 * @param fs - default: the real file system
 */
export function chooseDirectories(
  input: DirectoriesInput,
  fs?: DirectoriesFs,
): Promise<Directories> {
  return Promise.reject(new Error('NotImplemented: chooseDirectories', { cause: [input, fs] }));
}
