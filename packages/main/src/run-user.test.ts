import { describe, expect, it } from 'vitest';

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
