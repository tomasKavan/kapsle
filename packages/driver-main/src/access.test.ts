import { describe, expect, it } from 'vitest';

import { boot, deviceRegistry, member, read } from './testing/main-fixtures.js';

/** The `'@'` field of the device kind `main.<name>`, as `$introspect` shows it. */
async function field(name: string): Promise<unknown> {
  const kinds = member(await read(await boot(), '$introspect'), 'kinds');
  return member(member(member(kinds, `main.${name}`), 'fields'), '@');
}

describe('access', () => {
  it.each([
    ['describe', { call: 'manage' }],
    ['restart', { call: 'administer' }],
    ['reload', { call: 'administer' }],
  ])('[03 §2.4] %s is marked %o', async (name, access) => {
    expect(member(await field(name), 'access')).toEqual(access);
  });

  it.each([
    ['validate', { call: 'manage' }],
    ['revisions', { call: 'manage' }],
    ['revision', { call: 'manage' }],
    ['apply', { call: 'administer', proof: true }],
    ['rollback', { call: 'administer', proof: true }],
  ])('[03 §2.4] %s is marked %o', async (name, access) => {
    expect(member(await field(name), 'access')).toEqual(access);
  });

  it('[03 §2.4] restartDaemon needs administer and proof (34-04-05 §6.1, §8)', async () => {
    expect(member(await field('restartDaemon'), 'access')).toEqual({
      call: 'administer',
      proof: true,
    });
  });

  it.each([
    ['inspectPackage', { call: 'administer' }],
    ['installPackage', { call: 'administer', proof: true }],
    ['removePackage', { call: 'administer', proof: true }],
    ['enablePackage', { call: 'administer', proof: true }],
    ['disablePackage', { call: 'administer', proof: true }],
    ['discardStaged', { call: 'administer', proof: true }],
    ['rollbackPackages', { call: 'administer', proof: true }],
  ])('[03 §2.5] %s is marked %o', async (name, access) => {
    expect(member(await field(name), 'access')).toEqual(access);
  });

  it.each([
    ['inspectPackage', 'none', ['bad-source', 'busy', 'npm-failed']],
    [
      'installPackage',
      'mutates',
      [
        'bad-source',
        'busy',
        'in-use',
        'integrity-mismatch',
        'not-active',
        'npm-failed',
        'plugins-locked',
      ],
    ],
    [
      'removePackage',
      'mutates',
      ['builtin', 'busy', 'in-use', 'npm-failed', 'plugins-locked', 'system', 'unknown-package'],
    ],
    [
      'enablePackage',
      'mutates',
      ['builtin', 'busy', 'in-use', 'plugins-locked', 'unknown-package'],
    ],
    [
      'disablePackage',
      'mutates',
      ['builtin', 'busy', 'in-use', 'plugins-locked', 'unknown-package'],
    ],
    ['discardStaged', 'mutates', ['busy', 'plugins-locked']],
    ['rollbackPackages', 'mutates', ['busy', 'in-use', 'no-previous', 'plugins-locked']],
  ])('[03 §2.4] %s has the effect %s and its error kinds', async (name, effect, kinds) => {
    // introspection does not show the error kinds, so this is the device type itself
    const device = await (await deviceRegistry()).resolve('device', `main.${name}`);
    const method = member(member(device, 'fields'), '@');

    expect(member(method, 'effect')).toBe(effect);
    const errorKinds = member(method, 'errorKinds');
    expect(Array.isArray(errorKinds) ? errorKinds.map(String).sort() : errorKinds).toEqual(kinds);
  });

  it.each(['config', 'instances', 'packages'])(
    '[03 §2.4] the reading %s carries no mark',
    async (name) => {
      const reading = await field(name);

      expect(reading).toMatchObject({ shape: 'reading' });
      expect(reading).not.toHaveProperty('access');
    },
  );
});
