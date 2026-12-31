import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fromNpm,
  inspect,
  install,
  upload,
  type ShownReport,
} from './testing/package-methods-fixtures.js';
import {
  bootPackages,
  createPackagesFixture,
  integrityOf,
  plugin,
  pluginBlock,
  type PackageContent,
  type PackagesFixture,
} from './testing/packages-fixtures.js';

const ACME = '@acme/kapsle-x';
const B = '@b/kapsle-b';
const C = '@c/kapsle-c';
const OFF = '@off/kapsle-off';

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('b') });
  fx.publish(C, '1.0.0', { kapsle: pluginBlock('c') });
  fx.publish(OFF, '1.0.0', { kapsle: pluginBlock('off') });
});
afterEach(() => fx.dispose());

/** The report of the install of ACME 1.4.2 with this content. */
async function reportOf(content: PackageContent): Promise<ShownReport> {
  fx.publish(ACME, '1.4.2', content);
  return install(await bootPackages(fx), fromNpm(ACME));
}

describe('the report: the package', () => {
  it('[03 §2.5] has the name, the resolved version, the integrity of npm, and is `active`', async () => {
    fx.publish(ACME, '1.4.2', { kapsle: pluginBlock('acme') });

    const report = await install(await bootPackages(fx), fromNpm(ACME, '^1.0.0'));

    expect(report).toMatchObject({
      name: ACME,
      version: '1.4.2',
      integrity: integrityOf(ACME, '1.4.2'),
      status: 'active',
    });
    expect(report).not.toHaveProperty('detail');
  });

  it('[03 §8] `publisher` is the one of the registry', async () => {
    const report = await reportOf({ kapsle: pluginBlock('acme'), publisher: 'acme-dev' });

    expect(report.publisher).toBe('acme-dev');
  });

  it('[03 §8] `publisher` is absent when the registry gives none', async () => {
    expect(await reportOf({ kapsle: pluginBlock('acme') })).not.toHaveProperty('publisher');
  });

  it('[03 §2.5] `publisher` is absent for a `.tgz`, also of a name the registry knows', async () => {
    const content = { kapsle: pluginBlock('acme'), publisher: 'acme-dev' };
    fx.publish(ACME, '3.0.0', content);

    const report = await install(await bootPackages(fx), upload(fx, ACME, content));

    expect(report).toMatchObject({ name: ACME, version: '3.0.0' });
    expect(report).not.toHaveProperty('publisher');
  });
});

describe('the report: `requires`', () => {
  it('[03 §2.5] has each range, and `met: true` for the release and for another package', async () => {
    await fx.generation('current', [`${B}@1.0.0`]);
    const requires = { kapsle: '>=1.2 <2', [B]: '^1' };

    const report = await reportOf({ kapsle: pluginBlock('acme', { requires }) });

    expect(report.requires).toEqual({
      kapsle: { range: '>=1.2 <2', met: true },
      [B]: { range: '^1', met: true },
    });
  });

  it('[03 §2.5] is `{}` for a package without one', async () => {
    expect((await reportOf({ kapsle: pluginBlock('acme') })).requires).toEqual({});
  });

  it('[03 §2.5] `met` is of each one, not of all together', async () => {
    await fx.generation('current', [`${B}@1.0.0`, `${C}@1.0.0`, `${OFF}@1.0.0`]);
    await fx.disable(OFF);
    const requires = { kapsle: '>=2', '@gone/g': '^1', [B]: '^9', [C]: '^1', [OFF]: '^1' };
    fx.publish(ACME, '1.4.2', { kapsle: pluginBlock('acme', { requires }) });

    const report = await inspect(await bootPackages(fx), fromNpm(ACME));

    expect(report.status).toBe('incompatible');
    expect(report.requires).toEqual({
      kapsle: { range: '>=2', met: false },
      '@gone/g': { range: '^1', met: false },
      [B]: { range: '^9', met: false },
      [C]: { range: '^1', met: true },
      [OFF]: { range: '^1', met: false },
    });
  });
});

describe('the report: `plugins`', () => {
  it('[03 §2.5] has kind and id of each, `unresolved`', async () => {
    const contributes = [plugin('driver', 'acme.wm'), plugin('device', 'acme.wm')];

    const { plugins } = await reportOf({ kapsle: pluginBlock('acme', { contributes }) });

    expect(plugins).toHaveLength(2);
    expect(plugins).toEqual(
      expect.arrayContaining([
        { kind: 'driver', id: 'acme.wm', status: 'unresolved' },
        { kind: 'device', id: 'acme.wm', status: 'unresolved' },
      ]),
    );
  });

  it('[03 §2.5] one of a kind nobody defines is `unknown-kind`, with a detail; the package is `active`', async () => {
    const contributes = [plugin('driver', 'acme.one'), plugin('home-template', 'acme.plug')];

    const report = await reportOf({ kapsle: pluginBlock('acme', { contributes }) });

    expect(report.status).toBe('active');
    const statusOf = (id: string) => report.plugins.find((each) => each.id === id);
    expect(statusOf('acme.one')?.status).toBe('unresolved');
    expect(statusOf('acme.plug')?.status).toBe('unknown-kind');
    expect(statusOf('acme.plug')?.detail).toContain('home-template');
  });
});

describe('the report: `changes`', () => {
  it('[03 §2.5] a first install: the package and its dependencies, with `to` only', async () => {
    await fx.generation('current', [`${B}@1.0.0`]);
    fx.publish('crc', '4.3.2');

    const report = await reportOf({ kapsle: pluginBlock('acme'), dependencies: { crc: '^4' } });

    expect(report.changes).toEqual([
      { name: ACME, to: '1.4.2' },
      { name: 'crc', to: '4.3.2' },
    ]);
  });

  it('[03 §2.5] the first install of all, with no generation that runs', async () => {
    expect((await reportOf({ kapsle: pluginBlock('acme') })).changes).toEqual([
      { name: ACME, to: '1.4.2' },
    ]);
  });

  it('[03 §2.5] an update: what is added, changed and dropped; an unchanged package is not there', async () => {
    for (const spec of ['added@1.0.0', 'crc@4.3.2', 'crc@5.0.0', 'dropped@1.0.0', 'same@1.0.0']) {
      const [name = '', version = ''] = spec.split('@');
      fx.publish(name, version);
    }
    const kapsle = pluginBlock('acme');
    const before = { crc: '^4', dropped: '^1', same: '^1' };
    fx.publish(ACME, '1.0.0', { kapsle, dependencies: before });
    await fx.generation('current', [`${ACME}@1.0.0`, `${B}@1.0.0`]);

    const report = await reportOf({
      kapsle,
      dependencies: { added: '^1', crc: '^5', same: '^1' },
    });

    expect(report.changes).toEqual([
      { name: ACME, from: '1.0.0', to: '1.4.2' },
      { name: 'added', to: '1.0.0' },
      { name: 'crc', from: '4.3.2', to: '5.0.0' },
      { name: 'dropped', from: '1.0.0' },
    ]);
  });

  it('[03 §2.5] an older version than the one that runs: `from` is the higher', async () => {
    fx.publish(ACME, '2.0.0', { kapsle: pluginBlock('acme') });
    await fx.generation('current', [`${ACME}@2.0.0`]);

    expect((await reportOf({ kapsle: pluginBlock('acme') })).changes).toEqual([
      { name: ACME, from: '2.0.0', to: '1.4.2' },
    ]);
  });

  it('[03 §2.5] what was staged before is there too: the restart brings both', async () => {
    fx.publish(ACME, '1.0.0', { kapsle: pluginBlock('acme') });
    fx.publish(ACME, '1.1.0', { kapsle: pluginBlock('acme') });
    await fx.generation('current', [`${ACME}@1.0.0`]);
    await fx.generation('next', [`${ACME}@1.1.0`, `${B}@1.0.0`]);

    // `from` is what runs, not what was staged
    expect((await reportOf({ kapsle: pluginBlock('acme') })).changes).toEqual([
      { name: ACME, from: '1.0.0', to: '1.4.2' },
      { name: B, to: '1.0.0' },
    ]);
  });
});
