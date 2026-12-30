import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { chooseDirectories, type Directories, type DirectoriesInput } from './directories.js';
import { FakeDirectoriesFs } from './testing/fake-directories-fs.js';

// The path of the conffile is fixed, so the cases on the real file system stub Node's `stat`.
const stat = vi.hoisted(() => vi.fn<(path: string) => Promise<object>>());
vi.mock('node:fs/promises', () => ({ stat, default: { stat } }));

const CONFFILE = '/etc/kapsle/config.yaml';
const PACKAGE_ROOT = '/opt/app/node_modules/kapsle';

const input = (patch: Partial<DirectoriesInput> = {}): DirectoriesInput => ({
  env: {},
  platform: 'linux',
  homeDir: '/home/ada',
  packageRoot: PACKAGE_ROOT,
  ...patch,
});

/** A machine with the Debian package, or without it. */
function machine(service: boolean): FakeDirectoriesFs {
  const fs = new FakeDirectoriesFs();
  if (service) fs.put(CONFFILE);
  return fs;
}

/** The directories with every path normalised: a trailing slash means nothing. */
async function choose(service: boolean, patch: Partial<DirectoriesInput> = {}) {
  const chosen = await chooseDirectories(input(patch), machine(service));
  const { mode, configDir, stateDir, builtInRoot, systemRoot } = chosen;
  const normal: Directories = {
    mode,
    configDir: resolve(configDir),
    stateDir: resolve(stateDir),
    builtInRoot: resolve(builtInRoot),
    ...(systemRoot === undefined ? {} : { systemRoot: resolve(systemRoot) }),
  };
  return normal;
}

describe('which mode', () => {
  it('[basics/01 §3.2] service mode when /etc/kapsle/config.yaml exists', async () => {
    await expect(choose(true)).resolves.toMatchObject({ mode: 'service' });
  });

  it('[basics/01 §3.2] user mode when it does not exist', async () => {
    await expect(choose(false)).resolves.toMatchObject({ mode: 'user' });
  });

  it('[basics/01 §3.2] service mode when the user may not look into /etc/kapsle/', async () => {
    const fs = new FakeDirectoriesFs();
    fs.deny(CONFFILE);

    await expect(chooseDirectories(input(), fs)).resolves.toMatchObject({ mode: 'service' });
  });
});

describe('the directories of the table', () => {
  it('[basics/01 §3.2] service mode: config, state, built-in root and system root', async () => {
    await expect(choose(true)).resolves.toEqual({
      mode: 'service',
      configDir: '/etc/kapsle',
      stateDir: '/var/lib/kapsle',
      // `kapsle`'s own `node_modules` (basics/01 §3.1)
      builtInRoot: '/usr/lib/kapsle/lib/node_modules/kapsle/node_modules',
      systemRoot: '/usr/lib/kapsle/plugins/node_modules',
    });
  });

  it('[basics/01 §3.2] user mode on Linux: config and state in the home directory', async () => {
    await expect(choose(false)).resolves.toMatchObject({
      configDir: '/home/ada/.config/kapsle',
      stateDir: '/home/ada/.local/share/kapsle',
    });
  });

  it('[basics/01 §3.2] user mode on macOS: config and state in Application Support', async () => {
    await expect(
      choose(false, { platform: 'darwin', homeDir: '/Users/ada' }),
    ).resolves.toMatchObject({
      configDir: '/Users/ada/Library/Application Support/kapsle/config',
      stateDir: '/Users/ada/Library/Application Support/kapsle/state',
    });
  });

  it('[basics/01 §3.2] user mode: the built-in root is where kapsle is installed, and there is no system root', async () => {
    const chosen = await choose(false);

    expect(chosen.builtInRoot).toBe(join(PACKAGE_ROOT, 'node_modules'));
    expect(chosen).not.toHaveProperty('systemRoot');
  });
});

describe('the variables', () => {
  const MODES = [
    ['service', true, '/etc/kapsle', '/var/lib/kapsle'],
    ['user', false, '/home/ada/.config/kapsle', '/home/ada/.local/share/kapsle'],
  ] as const;

  describe.each(MODES)('in %s mode', (mode, service, configDir, stateDir) => {
    it('[basics/01 §3.2] KAPSLE_CONFIG_DIR replaces the config directory only', async () => {
      await expect(
        choose(service, { env: { KAPSLE_CONFIG_DIR: '/srv/conf' } }),
      ).resolves.toMatchObject({ mode, configDir: '/srv/conf', stateDir });
    });

    it('[basics/01 §3.2] KAPSLE_STATE_DIR replaces the state directory only', async () => {
      await expect(
        choose(service, { env: { KAPSLE_STATE_DIR: '/srv/state' } }),
      ).resolves.toMatchObject({ mode, configDir, stateDir: '/srv/state' });
    });

    it('[basics/01 §3.2] KAPSLE_HOME stands for <dir>/config and <dir>/state, and the mode stays', async () => {
      await expect(choose(service, { env: { KAPSLE_HOME: '/srv/k' } })).resolves.toMatchObject({
        mode,
        configDir: '/srv/k/config',
        stateDir: '/srv/k/state',
      });
    });

    it.each([
      ['KAPSLE_CONFIG_DIR', '/srv/conf', '/srv/conf', '/srv/k/state'],
      ['KAPSLE_STATE_DIR', '/srv/state', '/srv/k/config', '/srv/state'],
    ])('[basics/01 §3.2] %s wins over KAPSLE_HOME', async (name, dir, config, state) => {
      await expect(
        choose(service, { env: { KAPSLE_HOME: '/srv/k', [name]: dir } }),
      ).resolves.toMatchObject({ configDir: config, stateDir: state });
    });

    it('[basics/01 §3.2] an empty variable counts as not set', async () => {
      const env = { KAPSLE_HOME: '', KAPSLE_CONFIG_DIR: '', KAPSLE_STATE_DIR: '' };

      await expect(choose(service, { env })).resolves.toMatchObject({ configDir, stateDir });
    });

    it('[basics/01 §3.2] an empty specific variable leaves KAPSLE_HOME in force', async () => {
      const env = { KAPSLE_HOME: '/srv/k', KAPSLE_CONFIG_DIR: '', KAPSLE_STATE_DIR: '' };

      await expect(choose(service, { env })).resolves.toMatchObject({
        configDir: '/srv/k/config',
        stateDir: '/srv/k/state',
      });
    });
  });

  it('[basics/01 §3.2] a config.yaml in a directory a variable names does not make it service mode', async () => {
    const fs = new FakeDirectoriesFs();
    fs.put('/srv/k/config/config.yaml');

    const chosen = await chooseDirectories(input({ env: { KAPSLE_HOME: '/srv/k' } }), fs);

    expect(chosen.mode).toBe('user');
  });

  it('[basics/01 §3.2] variables do not change the built-in root or the system root', async () => {
    const env = { KAPSLE_HOME: '/srv/k' };

    await expect(choose(true, { env })).resolves.toMatchObject({
      builtInRoot: '/usr/lib/kapsle/lib/node_modules/kapsle/node_modules',
      systemRoot: '/usr/lib/kapsle/plugins/node_modules',
    });
    expect(await choose(false, { env })).not.toHaveProperty('systemRoot');
  });
});

// No `fs`: the real file system, with what the system answers to `stat` set by the case.
describe('which mode, on the real file system', () => {
  const failure = (code: string) => Object.assign(new Error(code), { code });

  it('[basics/01 §3.2] service mode when config.yaml is there', async () => {
    stat.mockReset().mockResolvedValue({});

    await expect(chooseDirectories(input())).resolves.toMatchObject({ mode: 'service' });

    expect(stat).toHaveBeenCalledWith(CONFFILE);
  });

  it.each(['ENOENT', 'ENOTDIR'])(
    '[basics/01 §3.2] user mode when config.yaml is not there (%s)',
    async (code) => {
      stat.mockReset().mockRejectedValue(failure(code));

      await expect(chooseDirectories(input())).resolves.toMatchObject({ mode: 'user' });
    },
  );

  it.each(['EACCES', 'EPERM'])(
    '[basics/01 §3.2] service mode when the user may not look (%s)',
    async (code) => {
      stat.mockReset().mockRejectedValue(failure(code));

      await expect(chooseDirectories(input())).resolves.toMatchObject({ mode: 'service' });
    },
  );

  it('[basics/01 §3.2] any other error chooses no mode', async () => {
    stat.mockReset().mockRejectedValue(failure('EIO'));

    await expect(chooseDirectories(input())).rejects.toMatchObject({ code: 'EIO' });
  });
});
