import { chmod, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { driverId } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { linkSocketPath } from './link-socket-path.js';
import { prepareRuntimeDir } from './runtime-dir.js';
import { FakeRuntimeDirFs } from './testing/fake-runtime-dir-fs.js';

const UID = 1000;
const world = () => ({ fs: new FakeRuntimeDirFs(UID), uid: UID });

describe('the runtime directory', () => {
  it('[05 §11] KAPSLE_RUNTIME_DIR overrides the default in service mode', async () => {
    const deps = world();
    const result = await prepareRuntimeDir({ mode: 'service', override: '/srv/run' }, deps);

    expect(result).toEqual({ ok: true, path: '/srv/run' });
    // systemd owns the directory: nothing is created or checked.
    expect(deps.fs.calls).toEqual([]);
  });

  it('[05 §11] KAPSLE_RUNTIME_DIR overrides the default in user mode', async () => {
    const deps = world();
    const result = await prepareRuntimeDir({ mode: 'user', override: '/home/u/run' }, deps);

    expect(result).toEqual({ ok: true, path: '/home/u/run' });
    expect(deps.fs.entry('/home/u/run')).toEqual({ kind: 'directory', uid: UID, mode: 0o700 });
  });

  it('[05 §11] the service mode default is /run/kapsle', async () => {
    const deps = world();
    const result = await prepareRuntimeDir({ mode: 'service' }, deps);

    expect(result).toEqual({ ok: true, path: '/run/kapsle' });
    expect(deps.fs.calls).toEqual([]);
  });

  it.each([1000, 1234])('[05 §11] the user mode default is /tmp/kapsle-%i', async (uid) => {
    const result = await prepareRuntimeDir(
      { mode: 'user' },
      { fs: new FakeRuntimeDirFs(uid), uid },
    );

    expect(result).toEqual({ ok: true, path: `/tmp/kapsle-${String(uid)}` });
  });

  it('[05 §11] an empty KAPSLE_RUNTIME_DIR counts as not set', async () => {
    const result = await prepareRuntimeDir({ mode: 'user', override: '' }, world());

    expect(result).toEqual({ ok: true, path: '/tmp/kapsle-1000' });
  });

  it('[05 §11] in user mode a missing directory is created with 0700', async () => {
    const deps = world();
    await prepareRuntimeDir({ mode: 'user' }, deps);

    expect(deps.fs.calls).toContainEqual({
      kind: 'makeDir',
      path: '/tmp/kapsle-1000',
      mode: 0o700,
    });
    expect(deps.fs.entry('/tmp/kapsle-1000')?.mode).toBe(0o700);
  });

  it('[05 §11] in user mode an own 0700 directory is accepted', async () => {
    const deps = world();
    deps.fs.put('/tmp/kapsle-1000', { kind: 'directory', uid: UID, mode: 0o700 });

    const result = await prepareRuntimeDir({ mode: 'user' }, deps);

    expect(result).toEqual({ ok: true, path: '/tmp/kapsle-1000' });
  });

  it('[05 §11] in user mode a directory of another user is refused', async () => {
    const deps = world();
    deps.fs.put('/tmp/kapsle-1000', { kind: 'directory', uid: 0, mode: 0o700 });

    const result = await prepareRuntimeDir({ mode: 'user' }, deps);

    expect(result).toEqual({ ok: false, path: '/tmp/kapsle-1000', kind: 'other-owner' });
  });

  it.each([0o750, 0o705, 0o720, 0o702, 0o710, 0o701, 0o777])(
    '[05 §11] in user mode a directory with mode %i (decimal) is open to others and refused',
    async (mode) => {
      // An override is checked like the default.
      for (const override of ['', '/home/u/run']) {
        const path = override === '' ? '/tmp/kapsle-1000' : override;
        const deps = world();
        deps.fs.put(path, { kind: 'directory', uid: UID, mode });

        const result = await prepareRuntimeDir({ mode: 'user', override }, deps);

        expect(result).toEqual({ ok: false, path, kind: 'open-to-others' });
      }
    },
  );

  it('[05 §11] in user mode a path that is not a directory is refused', async () => {
    const deps = world();
    deps.fs.put('/tmp/kapsle-1000', { kind: 'other', uid: UID, mode: 0o700 });

    const result = await prepareRuntimeDir({ mode: 'user' }, deps);

    expect(result).toEqual({ ok: false, path: '/tmp/kapsle-1000', kind: 'not-a-directory' });
  });
});

// No `deps`: the real file system, in a temp directory, and the user of this process.
describe('the runtime directory on disk', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kapsle-run-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const prepare = (override: string) => prepareRuntimeDir({ mode: 'user', override });

  it('[05 §11] in user mode a missing directory is created with 0700 and accepted again', async () => {
    const path = join(dir, 'run');

    expect(await prepare(path)).toEqual({ ok: true, path });
    expect((await stat(path)).mode & 0o777).toBe(0o700);
    expect(await prepare(path)).toEqual({ ok: true, path });
  });

  it('[05 §11] in user mode a directory open to others is refused and left as it is', async () => {
    await chmod(dir, 0o755);

    expect(await prepare(dir)).toEqual({ ok: false, path: dir, kind: 'open-to-others' });
    expect((await stat(dir)).mode & 0o777).toBe(0o755);
  });

  it('[05 §11] in user mode a file at the path is refused', async () => {
    const path = join(dir, 'run');
    await writeFile(path, '');

    expect(await prepare(path)).toEqual({ ok: false, path, kind: 'not-a-directory' });
  });

  it('[05 §11] in user mode a symlink to an own 0700 directory is refused', async () => {
    const path = join(dir, 'link');
    await symlink(dir, path);

    expect(await prepare(path)).toEqual({ ok: false, path, kind: 'not-a-directory' });
  });

  it('[05 §11] a directory that cannot be created is an error, not a result', async () => {
    await expect(prepare(join(dir, 'missing', 'run'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('the socket path', () => {
  it('[05 §11] the socket of a driver is <runtime dir>/links/<driverId>.sock', () => {
    expect(linkSocketPath('/run/kapsle', driverId('ext1'))).toBe('/run/kapsle/links/ext1.sock');
  });
});
