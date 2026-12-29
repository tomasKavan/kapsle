import { mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { takeRunUser } from './run-user.js';
import { FakeRunUser } from './testing/fake-run-user.js';

const STATE = '/var/lib/kapsle';
const KAPSLE = { uid: 990, gid: 991 };

/** A process of user `uid` on a machine whose state directory belongs to `kapsle`. */
function machine(uid: number): FakeRunUser {
  const user = new FakeRunUser(uid);
  user.put(STATE, KAPSLE);
  return user;
}

const take = (user: FakeRunUser, mode: 'service' | 'user' = 'service', stateDir = STATE) =>
  takeRunUser({ mode, stateDir }, { fs: user, process: user });

const changes = (user: FakeRunUser) => user.calls.filter(({ kind }) => kind !== 'directoryOwner');

describe('service mode', () => {
  it('[basics/01 §3.4] started as root it switches to the owner of the state directory', async () => {
    const user = machine(0);

    await expect(take(user)).resolves.toEqual({ ok: true, uid: KAPSLE.uid });

    expect(user.uid).toBe(KAPSLE.uid);
    expect(user.calls).toContainEqual({ kind: 'setgid', gid: KAPSLE.gid });
    expect(user.calls).toContainEqual({ kind: 'setuid', uid: KAPSLE.uid });
  });

  it("[basics/01 §3.4] root's supplementary groups are replaced by those of the owner", async () => {
    const user = machine(0);

    await take(user);

    // the fake refuses it after `setuid`, as the system does
    expect(user.calls).toContainEqual({ kind: 'initgroups', ...KAPSLE });
  });

  it('[basics/01 §3.4] started by the owner it changes nothing', async () => {
    const user = machine(KAPSLE.uid);

    await expect(take(user)).resolves.toEqual({ ok: true, uid: KAPSLE.uid });

    expect(changes(user)).toEqual([]);
  });

  it('[basics/01 §3.4] started by another user it is refused', async () => {
    const user = machine(1000);

    await expect(take(user)).resolves.toEqual({
      ok: false,
      kind: 'other-user',
      path: STATE,
      owner: KAPSLE.uid,
    });

    expect(changes(user)).toEqual([]);
  });

  it.each([0, 1000])(
    '[basics/01 §3.4] without a state directory it is refused (user %i)',
    async (uid) => {
      const user = new FakeRunUser(uid);

      await expect(take(user)).resolves.toEqual({ ok: false, kind: 'no-state-dir', path: STATE });

      expect(changes(user)).toEqual([]);
    },
  );

  it('[basics/01 §3.4] the owner is that of the state directory in use', async () => {
    const user = machine(0);
    user.put('/srv/state', { uid: 1500, gid: 1500 });

    await expect(take(user, 'service', '/srv/state')).resolves.toEqual({ ok: true, uid: 1500 });

    expect(user.uid).toBe(1500);
  });

  it('[basics/01 §3.5] a state directory owned by root keeps it root', async () => {
    const user = new FakeRunUser(0);
    user.put(STATE, { uid: 0, gid: 0 });

    await expect(take(user)).resolves.toEqual({ ok: true, uid: 0 });

    expect(user.uid).toBe(0);
  });
});

describe('user mode', () => {
  it.each([0, 1000])('[basics/01 §3.4] it runs as whoever started it (user %i)', async (uid) => {
    const user = machine(uid);

    await expect(take(user, 'user')).resolves.toEqual({ ok: true, uid });

    expect(changes(user)).toEqual([]);
  });

  it('[basics/01 §3.4] a missing state directory does not stop it', async () => {
    const user = new FakeRunUser(1000);

    await expect(take(user, 'user')).resolves.toEqual({ ok: true, uid: 1000 });
  });
});

// No `fs`: the real file system, in a temp directory. The process stays a fake.
describe('the state directory on disk', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kapsle-state-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const takeOnDisk = (stateDir: string, user: FakeRunUser) =>
    takeRunUser({ mode: 'service', stateDir }, { process: user });

  it('[basics/01 §3.4] root switches to the user and group that own the directory', async () => {
    const owner = await stat(dir);
    const user = new FakeRunUser(0);

    await expect(takeOnDisk(dir, user)).resolves.toEqual({ ok: true, uid: owner.uid });

    expect(user.uid).toBe(owner.uid);
    // a test run as root owns the directory as root: then nothing is switched
    const switched = owner.uid === 0 ? [] : [{ kind: 'setgid', gid: owner.gid }];
    expect(user.calls.filter(({ kind }) => kind === 'setgid')).toEqual(switched);
  });

  it('[basics/01 §3.4] another user is refused and told the owner', async () => {
    const owner = await stat(dir);

    await expect(takeOnDisk(dir, new FakeRunUser(owner.uid + 1000))).resolves.toEqual({
      ok: false,
      kind: 'other-user',
      path: dir,
      owner: owner.uid,
    });
  });

  it.each([
    ['nothing', 'missing'],
    ['a file', 'file'],
    ['a path below a file', 'file/state'],
  ])('[basics/01 §3.4] %s at the path is a missing state directory', async (_what, name) => {
    await writeFile(join(dir, 'file'), '');
    const path = join(dir, name);

    await expect(takeOnDisk(path, new FakeRunUser(0))).resolves.toEqual({
      ok: false,
      kind: 'no-state-dir',
      path,
    });
  });

  it('[basics/01 §3.4] any other error is an error, and the user is not changed', async () => {
    const path = join(dir, 'loop');
    await symlink(path, path);
    const user = new FakeRunUser(0);

    await expect(takeOnDisk(path, user)).rejects.toMatchObject({ code: 'ELOOP' });

    expect(user.calls).toEqual([]);
  });
});

/** The user functions of `process`; `@types/node` leaves `initgroups` out. */
interface Posix {
  getuid(): number;
  initgroups(uid: number, gid: number): void;
  setgid(gid: number): void;
  setuid(uid: number): void;
}

const isPosix = (value: object): value is Posix =>
  ['getuid', 'initgroups', 'setgid', 'setuid'].every((name) => name in value);

// No `process`: this process. A test may not change its user, so those calls are stubbed.
describe('the user of this process', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[basics/01 §3.4] in user mode it is the user who runs', async () => {
    await expect(takeRunUser({ mode: 'user', stateDir: STATE })).resolves.toEqual({
      ok: true,
      uid: process.getuid?.(),
    });
  });

  it('[basics/01 §3.4] root switches: the groups of the owner, then the group, then the user', async () => {
    const posix: object = process;
    if (!isPosix(posix)) throw new Error('this test needs a POSIX system');
    const calls: unknown[][] = [];
    vi.spyOn(posix, 'getuid').mockReturnValue(0);
    vi.spyOn(posix, 'initgroups').mockImplementation((uid, gid) => {
      calls.push(['initgroups', uid, gid]);
    });
    vi.spyOn(posix, 'setgid').mockImplementation((gid) => {
      calls.push(['setgid', gid]);
    });
    vi.spyOn(posix, 'setuid').mockImplementation((uid) => {
      calls.push(['setuid', uid]);
    });

    await expect(
      takeRunUser({ mode: 'service', stateDir: STATE }, { fs: machine(0) }),
    ).resolves.toEqual({ ok: true, uid: KAPSLE.uid });

    expect(calls).toEqual([
      ['initgroups', KAPSLE.uid, KAPSLE.gid],
      ['setgid', KAPSLE.gid],
      ['setuid', KAPSLE.uid],
    ]);
  });
});
