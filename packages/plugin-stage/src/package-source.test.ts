import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createStageFixture, pluginBlock, type StageFixture } from './testing/stage-fixtures.js';

const NAME = '@acme/a';
/** The longest name npm allows is 214 characters. */
const LONGEST = 'a'.repeat(214);
const someText: unknown = expect.stringMatching(/./);

let fx: StageFixture;

beforeEach(async () => {
  fx = await createStageFixture();
  // in the order of publishing: the last one is `latest`, though it is not the highest
  for (const version of ['1.0.0', '1.1.0', '1.2.0-beta.1', '2.0.0', '1.0.1']) {
    fx.publish(NAME, version, { kapsle: pluginBlock('acme') });
  }
});
afterEach(() => fx.dispose());

async function expectBadSource(npm: { name: string; version?: string }): Promise<void> {
  expect(await fx.install({ npm })).toEqual({
    ok: false,
    kind: 'bad-source',
    message: someText,
  });
  expect(fx.npm.runs).toEqual([]);
  expect(await fx.entries()).toEqual([]);
}

describe('[04 §9.3] what may reach npm', () => {
  it.each([
    ['empty', ''],
    ['with a space', 'a b'],
    ['with a path', '../x'],
    ['with a path in a scope', '@acme/../x'],
    ['with a slash but no scope', 'acme/x'],
    ['with a leading `.`', '.x'],
    ['with a leading `_`', '_x'],
    ['with a leading `-`', '--global'],
    ['with a version in it', 'x@1.0.0'],
    ['that is a URL', 'https://evil.test/x.tgz'],
    ['with a scope only', '@acme'],
    ['with a scope and an empty name', '@acme/'],
    ['with an empty scope', '@/x'],
    ['longer than 214', `${LONGEST}a`],
  ])('[04 §11] a `name` %s is `bad-source`, npm is not run', async (_what, name) => {
    await expectBadSource({ name });
  });

  it.each([
    'https://evil.test/x.tgz',
    'git+ssh://git@evil.test/x.git',
    'github:evil/x',
    'evil/x',
    'file:../x.tgz',
    '../x',
    'npm:other@1.0.0',
    '1.0.0 --registry=https://evil.test',
  ])('[04 §9.3] the `version` `%s` is `bad-source`, npm is not run', async (version) => {
    await expectBadSource({ name: NAME, version });
  });

  it('[03 §2.5] a tag is no version and no range: `bad-source`', async () => {
    await expectBadSource({ name: NAME, version: 'beta' });
  });

  it.each([
    ['1.0.0', '1.0.0'],
    ['1.2.0-beta.1', '1.2.0-beta.1'],
    ['^1.0.0', '1.1.0'],
    ['1.0.x', '1.0.1'],
    ['>=1.0.0 <2', '1.1.0'],
    ['1.0.0 || 2.0.0', '2.0.0'],
  ])('[03 §2.5] the `version` `%s` is accepted and installs %s', async (version, installed) => {
    expect(await fx.install({ npm: { name: NAME, version } })).toMatchObject({
      ok: true,
      outcome: 'staged',
      built: { installed: { name: NAME, version: installed } },
    });
  });

  it('[03 §2.5] no `version` installs `latest`', async () => {
    expect(await fx.install({ npm: { name: NAME } })).toMatchObject({
      ok: true,
      built: { installed: { name: NAME, version: '1.0.1' } },
    });
  });

  it.each(['kapsle-x', 'x.y_z-1', LONGEST])(
    '[03 §2.5] the `name` `%s` is accepted',
    async (name) => {
      fx.publish(name, '1.0.0', { kapsle: pluginBlock('other') });

      expect(await fx.install({ npm: { name } })).toMatchObject({
        ok: true,
        built: { installed: { name } },
      });
    },
  );
});
