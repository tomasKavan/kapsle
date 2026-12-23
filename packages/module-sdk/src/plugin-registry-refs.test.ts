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

const nested: KindSpec = { name: 'acme.nested', members: 'nestable: true,' };
const flat: KindSpec = { name: 'acme.flat' };

async function make(plugins: readonly PluginSpec[], kinds: readonly KindSpec[] = []) {
  const fixture = await createRegistryFixture(plugins, [nested, flat, ...kinds]);
  removals.push(fixture.remove);
  return fixture;
}

/** JavaScript of a ref to a plugin of `kind`. */
const ref = (kind: string): string => `Values.plugin('${kind}')`;

/** A plugin whose `config` is the value type `config`, JavaScript over `Values`. */
const configured = (id: string, config: string, kind = 'driver'): PluginSpec => ({
  kind,
  id,
  factory: `({ Values }) => ({ meta: { label: { en: 'x' } }, config: ${config} })`,
});

const withRef = (id: string, to: string, kind = 'driver'): PluginSpec =>
  configured(id, `Values.struct({ ctrl: ${ref(to)} })`, kind);

describe('[04] registry: plugin refs in `config`', () => {
  it('[04 §8] a ref to a nestable kind resolves, also when that kind has no plugin', async () => {
    const { registry } = await make([withRef('acme.good', nested.name)]);

    expect(registry.list(nested.name)).toEqual([]);
    await expect(registry.resolve('driver', 'acme.good')).resolves.toBeDefined();
  });

  it.each(['device', 'driver', flat.name])(
    '[04 §11] a ref to the non-nestable kind `%s` is `load-failed`',
    async (kind) => {
      const { registry } = await make([
        withRef('acme.good', nested.name),
        withRef('acme.bad', kind),
      ]);

      // the control: only the referred kind differs
      await expect(registry.resolve('driver', 'acme.good')).resolves.toBeDefined();
      await rejectionOf(registry, 'driver', 'acme.bad');
    },
  );

  it('[04 §11] a ref to a kind no active package defines is `load-failed`', async () => {
    const { registry } = await make([
      withRef('acme.good', nested.name),
      withRef('acme.bad', 'acme.nowhere'),
    ]);

    await expect(registry.resolve('driver', 'acme.good')).resolves.toBeDefined();
    await rejectionOf(registry, 'driver', 'acme.bad');
  });

  it.each<[string, (inner: string) => string]>([
    ['the `config` itself', (r) => r],
    ['a struct in a struct', (r) => `Values.struct({ a: Values.struct({ b: ${r} }) })`],
    ['an array', (r) => `Values.struct({ a: Values.array(${r}) })`],
    ['a record', (r) => `Values.struct({ a: Values.record(${r}) })`],
    [
      'the second variant of a union',
      (r) => `Values.union('t', { a: Values.struct({}), b: Values.struct({ c: ${r} }) })`,
    ],
    ['an optional member', (r) => `Values.struct({ a: Values.optional(${r}) })`],
    [
      'an array of structs in a record',
      (r) => `Values.record(Values.array(Values.struct({ a: ${r} })))`,
    ],
  ])('[04 §8] a ref is found in %s', async (_name, wrap) => {
    const { registry } = await make([
      configured('acme.good', wrap(ref(nested.name))),
      configured('acme.bad', wrap(ref('device'))),
    ]);

    await expect(registry.resolve('driver', 'acme.good')).resolves.toBeDefined();
    await rejectionOf(registry, 'driver', 'acme.bad');
  });

  it.each([
    ['first', ['device', nested.name, nested.name]],
    ['last', [nested.name, nested.name, 'device']],
  ])('[04 §8] one bad ref, %s among good ones, is `load-failed`', async (_name, kinds) => {
    const members = (list: readonly string[]): string =>
      `Values.struct({ ${list.map((kind, i) => `m${String(i)}: ${ref(kind)}`).join(', ')} })`;
    const { registry } = await make([
      configured('acme.good', members([nested.name, nested.name, nested.name])),
      configured('acme.bad', members(kinds)),
    ]);

    await expect(registry.resolve('driver', 'acme.good')).resolves.toBeDefined();
    await rejectionOf(registry, 'driver', 'acme.bad');
  });

  it.each(['driver', 'api', nested.name])(
    '[04 §6.2] the refs of a `%s` plugin are checked',
    async (kind) => {
      const { registry } = await make([
        withRef('acme.good', nested.name, kind),
        withRef('acme.bad', 'device', kind),
      ]);

      await expect(registry.resolve(kind, 'acme.good')).resolves.toBeDefined();
      await rejectionOf(registry, kind, 'acme.bad');
    },
  );

  it('[04 §6.2] the failure is memoized; `describe` rejects too; others still resolve', async () => {
    const { registry, log } = await make([
      withRef('acme.bad', 'device'),
      withRef('acme.good', nested.name),
    ]);

    const first = await rejectionOf(registry, 'driver', 'acme.bad');

    await expect(rejectionOf(registry, 'driver', 'acme.bad')).resolves.toBe(first);
    await expect(registry.describe('driver', 'acme.bad')).rejects.toBe(first);
    expect(log.factories).toEqual(['driver acme.bad']);
    await expect(registry.resolve('driver', 'acme.good')).resolves.toBeDefined();
  });

  it('[04 §6.2] a nestable kind’s plugin may refer to its own kind: no cycle', async () => {
    const { registry } = await make([
      withRef('acme.a', nested.name, nested.name),
      withRef('acme.b', nested.name, nested.name),
    ]);

    await expect(
      Promise.all([
        registry.resolve(nested.name, 'acme.a'),
        registry.resolve(nested.name, 'acme.b'),
      ]),
    ).resolves.toHaveLength(2);
  });

  it('[04 §6.2] the check imports no plugin of the referred kind', async () => {
    const { registry, log } = await make([
      withRef('acme.good', nested.name),
      { kind: nested.name, id: 'acme.inner' },
    ]);

    await registry.resolve('driver', 'acme.good');

    expect(log.imports).not.toContain(`${nested.name} acme.inner`);
    expect(log.factories).toEqual(['driver acme.good']);
  });

  it('[04 §6.2] a referred kind whose definition fails to load: `load-failed`', async () => {
    const { registry } = await make(
      [withRef('acme.bad', 'acme.broken'), withRef('acme.good', nested.name)],
      [{ name: 'acme.broken', source: `throw new Error('at import');\n` }],
    );

    await expect(registry.resolve('driver', 'acme.good')).resolves.toBeDefined();
    await rejectionOf(registry, 'driver', 'acme.bad');
  });
});
