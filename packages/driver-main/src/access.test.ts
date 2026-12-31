import { describe, expect, it } from 'vitest';

import { boot, member, read } from './testing/main-fixtures.js';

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

  it.each(['config', 'instances', 'packages'])(
    '[03 §2.4] the reading %s carries no mark',
    async (name) => {
      const reading = await field(name);

      expect(reading).toMatchObject({ shape: 'reading' });
      expect(reading).not.toHaveProperty('access');
    },
  );
});
