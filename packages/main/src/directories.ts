import { stat } from 'node:fs/promises';
import { join } from 'node:path';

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
export async function chooseDirectories(
  input: DirectoriesInput,
  fs: DirectoriesFs = realFs,
): Promise<Directories> {
  // `denied` counts as existing.
  const mode = (await fs.look('/etc/kapsle/config.yaml')) === 'missing' ? 'user' : 'service';
  const table = mode === 'service' ? serviceDirectories() : userDirectories(input);
  const home = set(input.env['KAPSLE_HOME']);
  return {
    ...table,
    mode,
    configDir:
      set(input.env['KAPSLE_CONFIG_DIR']) ??
      (home === undefined ? table.configDir : join(home, 'config')),
    stateDir:
      set(input.env['KAPSLE_STATE_DIR']) ??
      (home === undefined ? table.stateDir : join(home, 'state')),
  };
}

function serviceDirectories(): Omit<Directories, 'mode'> {
  return {
    configDir: '/etc/kapsle',
    stateDir: '/var/lib/kapsle',
    builtInRoot: '/usr/lib/kapsle/lib/node_modules/kapsle/node_modules',
    systemRoot: '/usr/lib/kapsle/plugins/node_modules',
  };
}

function userDirectories(input: DirectoriesInput): Omit<Directories, 'mode'> {
  const builtInRoot = join(input.packageRoot, 'node_modules');
  if (input.platform === 'darwin') {
    const base = join(input.homeDir, 'Library', 'Application Support', 'kapsle');
    return { configDir: join(base, 'config'), stateDir: join(base, 'state'), builtInRoot };
  }
  return {
    configDir: join(input.homeDir, '.config', 'kapsle'),
    stateDir: join(input.homeDir, '.local', 'share', 'kapsle'),
    builtInRoot,
  };
}

/** An empty variable counts as not set. */
function set(value: string | undefined): string | undefined {
  return value === '' ? undefined : value;
}

const realFs: DirectoriesFs = {
  async look(path) {
    try {
      await stat(path);
      return 'present';
    } catch (error) {
      if (error instanceof Error && 'code' in error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return 'missing';
        if (error.code === 'EACCES' || error.code === 'EPERM') return 'denied';
      }
      throw error;
    }
  },
};
