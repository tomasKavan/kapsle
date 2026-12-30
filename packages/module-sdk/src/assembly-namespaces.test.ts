import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { assembleManifest } from './assemble-manifest.js';
import {
  block,
  createFixture,
  detailOf,
  type Fixture,
  idsOf,
  kind,
  plugin,
  statusOf,
} from './testing/assembly-fixtures.js';

let fx: Fixture;
beforeEach(async () => {
  fx = await createFixture();
  await fx.addHost();
});
afterEach(() => fx.remove());

const assemble = () => assembleManifest(fx.input());

/** A plugin package of the user root with these `namespaces` and driver ids. */
const addDrivers = (name: string, namespaces: readonly string[] | undefined, ...ids: string[]) =>
  fx.add('user', name, {
    kapsle: block({ namespaces, contributes: ids.map((id) => plugin('driver', id)) }),
  });

/** The table of 04 §4. */
const reserved = [
  'modbus-kit',
  'unipi',
  'dali',
  'onewire',
  'system',
  'auth',
  'home',
  'sensor',
  'almanac',
  'ism8i',
  'mimb19n',
  'heating',
  'rainwater',
  'airgenio',
  'dyp',
  'dallas',
  'maxim',
];

describe('[04 §4] assembly: namespaces', () => {
  it.each([
    ['with `namespaces`', ['acme']],
    ['without `namespaces`', undefined],
  ])(
    '[04 §11] an unprefixed plugin id in a plugin package %s is `invalid`',
    async (_name, namespaces) => {
      await addDrivers('@good/kapsle-good', ['good'], 'good.one');
      await addDrivers('@acme/kapsle-bad', namespaces, 'onboard');

      const result = await assemble();

      expect(statusOf(result, '@acme/kapsle-bad')).toEqual(['invalid']);
      expect(detailOf(result, '@acme/kapsle-bad')).toContain('onboard');
      expect(statusOf(result, '@good/kapsle-good')).toEqual(['active']);
      expect(idsOf(result, 'driver')).toEqual(['good.one']);
    },
  );

  it.each(reserved)(
    '[04 §11] a plugin package in the reserved namespace `%s` is `invalid`',
    async (namespace) => {
      await addDrivers('@acme/kapsle-bad', [namespace], `${namespace}.wm`);

      const result = await assemble();

      expect(statusOf(result, '@acme/kapsle-bad')).toEqual(['invalid']);
      expect(detailOf(result, '@acme/kapsle-bad')).toContain(namespace);
      expect(idsOf(result, 'driver')).toEqual([]);
    },
  );

  it('[04 §4] a namespace used by a built-in package is reserved too', async () => {
    await addDrivers('@acme/kapsle-wm', ['newvendor'], 'newvendor.wm');
    expect(statusOf(await assemble(), '@acme/kapsle-wm')).toEqual(['active']);

    await fx.add('builtin', '@kapsle/driver-new', {
      kapsle: block({ contributes: [plugin('driver', 'newvendor.own')] }),
    });
    const result = await assemble();

    expect(statusOf(result, '@kapsle/driver-new')).toEqual(['active']);
    expect(statusOf(result, '@acme/kapsle-wm')).toEqual(['invalid']);
    expect(idsOf(result, 'driver')).toEqual(['newvendor.own']);
  });

  it.each([
    ['a plugin id', 'other.wm', { contributes: [plugin('driver', 'other.wm')] }],
    ['a defined kind', 'other.thing', { defines: [kind('other.thing')] }],
    ['an unprefixed defined kind', 'thing', { defines: [kind('thing')] }],
  ])(
    "[04 §4] %s outside the package's `namespaces` is `invalid`",
    async (_name, offender, keys) => {
      await fx.add('user', '@acme/kapsle-bad', {
        kapsle: block({ namespaces: ['acme', 'acme2'], ...keys }),
      });

      const result = await assemble();

      expect(statusOf(result, '@acme/kapsle-bad')).toEqual(['invalid']);
      expect(detailOf(result, '@acme/kapsle-bad')).toContain(offender);
      expect(result.manifest.kinds.has(offender)).toBe(false);
      expect(idsOf(result, 'driver')).toEqual([]);
    },
  );

  it.each(['system', 'user'] as const)(
    '[04 §11] a `@kapsle/*` package in the %s root with unprefixed and reserved ids is `active`',
    async (source) => {
      await fx.add(source, '@kapsle/unipi', {
        kapsle: block({
          contributes: [plugin('driver', 'onboard'), plugin('driver', 'unipi.handshake')],
        }),
      });

      const result = await assemble();

      expect(statusOf(result, '@kapsle/unipi')).toEqual(['active']);
      expect(idsOf(result, 'driver')).toEqual(['onboard', 'unipi.handshake']);
    },
  );

  it.each([
    ['a malformed block', 'invalid', block({ contributes: 'x' })],
    [
      'a duplicate id',
      'conflict',
      block({ contributes: [plugin('driver', 'x'), plugin('driver', 'x')] }),
    ],
    ['an unmet `requires`', 'incompatible', block({ requires: { kapsle: '>=9' } })],
    ['a plugin of an unknown kind', 'active', block({ contributes: [plugin('nothing', 'x')] })],
  ])(
    '[04 §11] a later `@kapsle/*` package with %s does not fail assembly',
    async (_name, status, kapsle) => {
      await fx.add('user', '@kapsle/home', { kapsle });

      const result = await assemble();

      expect(statusOf(result, '@kapsle/home')).toEqual([status]);
      expect(statusOf(result, '@kapsle/module-sdk')).toEqual(['active']);
    },
  );

  it('[04 §11] two plugin packages with one namespace are both `conflict`', async () => {
    await fx.add('system', '@one/kapsle-a', {
      kapsle: block({ namespaces: ['acme'], contributes: [plugin('driver', 'acme.a')] }),
    });
    await addDrivers('@two/kapsle-b', ['acme'], 'acme.b');
    await addDrivers('@good/kapsle-good', ['good'], 'good.one');

    const result = await assemble();

    for (const name of ['@one/kapsle-a', '@two/kapsle-b']) {
      expect(statusOf(result, name)).toEqual(['conflict']);
      expect(detailOf(result, name)).toContain('acme');
    }
    expect(statusOf(result, '@good/kapsle-good')).toEqual(['active']);
    expect(idsOf(result, 'driver')).toEqual(['good.one']);
  });
});

describe('[04 §4] assembly: `namespaceSegment`', () => {
  const addDefinitions = async (id: string) => {
    await fx.add('builtin', '@kapsle/hw-definitions', {
      kapsle: block({ defines: [{ ...kind('hw-definition'), namespaceSegment: 2 }] }),
    });
    await fx.add('user', '@acme/kapsle-defs', {
      kapsle: block({ namespaces: ['acme'], contributes: [plugin('hw-definition', id)] }),
    });
  };

  it.each([
    ['modbus/acme/wm-3f', 'active'],
    // the segment is the namespace, not the part before a `.` of the id
    ['other.bus/acme/wm-3f', 'active'],
    ['modbus/other/wm-3f', 'invalid'],
    ['acme/other/wm-3f', 'invalid'],
  ])('[04 §11] with `namespaceSegment: 2` the id %s is `%s`', async (id, status) => {
    await addDefinitions(id);

    const result = await assemble();

    expect(statusOf(result, '@acme/kapsle-defs')).toEqual([status]);
    expect(idsOf(result, 'hw-definition')).toEqual(status === 'active' ? [id] : []);
  });

  it.each(['acme', 'acme.wm-3f'])(
    '[04 §11] with `namespaceSegment: 2` the id %s of one segment is unprefixed',
    async (id) => {
      await addDefinitions(id);

      const result = await assemble();

      expect(statusOf(result, '@acme/kapsle-defs')).toEqual(['invalid']);
    },
  );
});
