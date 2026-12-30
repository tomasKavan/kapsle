import { afterEach, describe, expect, it } from 'vitest';

import {
  createRegistryFixture,
  type KindSpec,
  type PluginSpec,
  rejectionOf,
} from './testing/registry-fixtures.js';

const removals: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(removals.splice(0).map((remove) => remove()));
});

async function make(plugins: readonly PluginSpec[], kinds: readonly KindSpec[] = []) {
  const fixture = await createRegistryFixture(plugins, kinds);
  removals.push(fixture.remove);
  return fixture;
}

const label = `meta: { label: { en: 'x' } }`;
const good: PluginSpec = { kind: 'device', id: 'acme.good' };

/** A factory that waits on another plugin of its kind, or on itself. */
const waitsOn = (kind: string, id: string): string =>
  `async ({ plugins }) => ({ ${label}, other: await plugins.resolve('${kind}', '${id}') })`;

const device = (id: string, factory: string): PluginSpec => ({ kind: 'device', id, factory });

describe('[04] registry: cycles', () => {
  it('[04 §11] a factory that waits on itself is `load-failed`', async () => {
    const { registry, log } = await make([
      device('acme.self', waitsOn('device', 'acme.self')),
      good,
    ]);

    const first = await rejectionOf(registry, 'device', 'acme.self');

    await expect(rejectionOf(registry, 'device', 'acme.self')).resolves.toBe(first);
    expect(log.factories).toEqual(['device acme.self']);
    await expect(registry.resolve('device', 'acme.good')).resolves.toBeDefined();
  });

  it.each([
    ['two', ['acme.a', 'acme.b']],
    ['three', ['acme.a', 'acme.b', 'acme.c']],
  ])(
    '[04 §11] %s factories waiting on each other are all `load-failed`, without a hang',
    async (_count, ids) => {
      const ring = ids.map((id, i) =>
        device(id, waitsOn('device', ids[(i + 1) % ids.length] ?? id)),
      );
      const { registry, log } = await make([...ring, good]);

      await rejectionOf(registry, 'device', 'acme.a');
      for (const id of ids) await rejectionOf(registry, 'device', id);

      expect([...log.factories].sort()).toEqual(ids.map((id) => `device ${id}`));
      await expect(registry.resolve('device', 'acme.good')).resolves.toBeDefined();
    },
  );

  it('[04 §6.2] a cycle resolved from outside at both ends is rejected', async () => {
    // both factories run before either asks for the other
    const meet = (other: string) => `async ({ plugins }, log) => {
  await log.arrive(2);
  return { ${label}, other: await plugins.resolve('device', '${other}') };
}`;
    const { registry, log } = await make([
      device('acme.a', meet('acme.b')),
      device('acme.b', meet('acme.a')),
    ]);

    await Promise.all([
      rejectionOf(registry, 'device', 'acme.a'),
      rejectionOf(registry, 'device', 'acme.b'),
    ]);

    expect([...log.factories].sort()).toEqual(['device acme.a', 'device acme.b']);
  });

  const helperKind: KindSpec = {
    name: 'acme.thing',
    members: `kit: (plugins) => ({ own: { thing: (id) => plugins.resolve('acme.thing', id) } }),`,
  };
  const viaHelper = (id: string, other: string): PluginSpec => ({
    kind: 'acme.thing',
    id,
    factory: `async ({ own }) => ({ ${label}, other: await own.thing('${other}') })`,
  });

  it.each([
    ['itself', [viaHelper('acme.a', 'acme.a')]],
    ['each other', [viaHelper('acme.a', 'acme.b'), viaHelper('acme.b', 'acme.a')]],
  ])(
    '[04 §6.2] factories waiting on %s through an owner kit helper are rejected',
    async (_name, plugins) => {
      const { registry } = await make(plugins, [helperKind]);

      for (const { id } of plugins) await rejectionOf(registry, 'acme.thing', id);
    },
  );

  it('[04 §6.2] two factories waiting on one third plugin are not a cycle', async () => {
    const { registry, log } = await make([
      device('acme.a', waitsOn('device', 'acme.shared')),
      device('acme.b', waitsOn('device', 'acme.shared')),
      device('acme.shared', `async () => { await null; return { ${label} }; }`),
    ]);

    const [a, b] = await Promise.all([
      registry.resolve<{ other: unknown }>('device', 'acme.a'),
      registry.resolve<{ other: unknown }>('device', 'acme.b'),
    ]);

    expect(b.other).toBe(a.other);
    expect(log.factories.filter((f) => f === 'device acme.shared')).toHaveLength(1);
  });

  it('[04 §11] a plugin that imports a `@kapsle/*` package at runtime is `load-failed`', async () => {
    const source = (head: string) => `${head}export default () => ({ ${label} });\n`;
    const { registry } = await make([
      {
        kind: 'device',
        id: 'acme.imports',
        source: source(`import '@kapsle/module-sdk';\n`),
      },
      { kind: 'device', id: 'acme.clean', source: source('') },
    ]);

    await rejectionOf(registry, 'device', 'acme.imports');
    await expect(registry.resolve('device', 'acme.clean')).resolves.toBeDefined();
  });
});

/** Rejected, memoized, and another plugin still resolves (04 §6.2, §7). */
async function expectLoadFailed(
  { registry }: Awaited<ReturnType<typeof make>>,
  kind: string,
  id: string,
): Promise<unknown> {
  const first = await rejectionOf(registry, kind, id);
  await expect(rejectionOf(registry, kind, id)).resolves.toBe(first);
  await expect(registry.resolve('device', 'acme.good')).resolves.toBeDefined();
  return first;
}

describe('[04] registry: failures', () => {
  it.each<readonly [string, Partial<PluginSpec>]>([
    ['module is missing', { path: './dist/missing.js' }],
    ['module throws on import', { source: `throw new Error('at import');\n` }],
    ['export is missing', { source: `export const other = () => ({});\n`, export: 'Wanted' }],
    ['default export is missing', { source: `export const other = () => ({});\n` }],
    ['export is not a function', { source: `export default { ${label} };\n` }],
    ['factory throws', { factory: `() => { throw new Error('boom'); }` }],
    ['factory’s promise rejects', { factory: `() => Promise.reject(new Error('boom'))` }],
  ])('[04 §7] a plugin whose %s is `load-failed`', async (_name, spec) => {
    const fixture = await make([{ kind: 'device', id: 'acme.bad', ...spec }, good]);

    await expectLoadFailed(fixture, 'device', 'acme.bad');

    expect(fixture.log.factories.filter((f) => f === 'device acme.bad').length).toBeLessThanOrEqual(
      1,
    );
  });

  it('[04 §7] a plugin its guard throws on is `load-failed`', async () => {
    const fixture = await make(
      [{ kind: 'acme.thing', id: 'acme.bad' }, good],
      [{ name: 'acme.thing', members: `guard: () => { throw new Error('bad shape'); },` }],
    );

    await expectLoadFailed(fixture, 'acme.thing', 'acme.bad');

    expect(fixture.log.factories.filter((f) => f === 'acme.thing acme.bad')).toHaveLength(1);
  });

  it.each<readonly [string, Partial<KindSpec>]>([
    ['module is missing', { path: './dist/missing.js' }],
    ['module throws on import', { source: `throw new Error('at import');\n` }],
    ['export is missing', { source: `export const other = {};\n`, export: 'wantedKind' }],
    [
      '`kind` differs from `defines[].kind`',
      {
        source: `export default { kind: 'acme.another', meta: { ${label} }, guard: (mod) => mod };\n`,
      },
    ],
  ])('[04 §5.1] a plugin of a kind whose definition %s is `load-failed`', async (_name, spec) => {
    const fixture = await make(
      [{ kind: 'acme.thing', id: 'acme.one' }, good],
      [{ name: 'acme.thing', ...spec }],
    );

    await expectLoadFailed(fixture, 'acme.thing', 'acme.one');
  });

  const inDefinition: KindSpec = { name: 'acme.thing', members: `keptOutside: true,` };
  const inEntry: KindSpec = { name: 'acme.thing', keptOutside: true };

  it.each([
    ['definition has `keptOutside` and its `defines` entry has not', inDefinition],
    ['`defines` entry has `keptOutside` and its definition has not', inEntry],
  ])('[04 §11] every plugin of a kind whose %s is rejected', async (_name, spec) => {
    const { registry } = await make(
      [
        { kind: 'acme.thing', id: 'acme.one' },
        { kind: 'acme.thing', id: 'acme.two' },
      ],
      [spec],
    );

    await rejectionOf(registry, 'acme.thing', 'acme.one');
    await rejectionOf(registry, 'acme.thing', 'acme.two');
  });

  it('[04 §6.2] a `keptOutside` mismatch is memoized, calls no factory and stops no other kind', async () => {
    const fixture = await make([{ kind: 'acme.thing', id: 'acme.one' }, good], [inDefinition]);

    await expectLoadFailed(fixture, 'acme.thing', 'acme.one');

    expect(fixture.log.factories).toEqual(['device acme.good']);
  });

  it('[04 §6.2] an unknown kind rejects, and a plugin of an `unknown-kind` is not there', async () => {
    const { registry, log } = await make([{ kind: 'acme.orphaned', id: 'acme.one' }, good]);

    expect(registry.has('acme.orphaned', 'acme.one')).toBe(false);
    expect(registry.list('acme.orphaned')).toEqual([]);
    await expect(registry.resolve('acme.orphaned', 'acme.one')).rejects.toThrow();
    await expect(registry.describe('acme.orphaned', 'acme.one')).rejects.toThrow();
    await expect(registry.resolve('no-such-kind', 'acme.good')).rejects.toThrow();
    expect(log.imports).toEqual([]);
  });
});
