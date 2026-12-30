import { afterEach, describe, expect, it } from 'vitest';

import { createPluginRegistry } from './index.js';
import { pluginRegistryContract } from './testing/contract/plugin-registry-contract.js';
import {
  createRegistryFixture,
  hostKits,
  type KindSpec,
  type PluginSpec,
} from './testing/registry-fixtures.js';
import { Values } from './values.js';

const removals: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(removals.splice(0).map((remove) => remove()));
});

async function make(plugins: readonly PluginSpec[], kinds: readonly KindSpec[] = []) {
  const fixture = await createRegistryFixture(plugins, kinds);
  removals.push(fixture.remove);
  return fixture;
}

const relay: PluginSpec = { kind: 'device', id: 'acme.relay' };
const broken: PluginSpec = {
  kind: 'device',
  id: 'acme.broken',
  factory: `() => { throw new Error('boom'); }`,
};

pluginRegistryContract(async () => {
  const f = await make([relay, broken]);
  return {
    registry: f.registry,
    plugin: {
      kind: relay.kind,
      id: relay.id,
      package: f.package,
      version: f.version,
      root: f.root,
    },
    failing: broken,
    loads: () => f.log.factories.length,
  };
});

describe('[04] registry: manifest reads and laziness', () => {
  it('[04 §6.2] has and list of an absent kind or id are false and empty', async () => {
    const { registry } = await make([relay, { kind: 'driver', id: 'acme.wm' }]);

    expect(registry.has('device', 'acme.relay')).toBe(true);
    expect(registry.has('device', 'acme.wm')).toBe(false);
    expect(registry.has('driver', 'acme.relay')).toBe(false);
    expect(registry.has('no-such-kind', 'acme.relay')).toBe(false);
    expect(registry.list('device')).toEqual(['acme.relay']);
    expect(registry.list('api')).toEqual([]);
    expect(registry.list('no-such-kind')).toEqual([]);
  });

  it('[04 §11] building the registry, has, list and locate import nothing', async () => {
    const { registry, log } = await make(
      [relay, { kind: 'acme.thing', id: 'acme.one' }],
      [{ name: 'acme.thing' }],
    );

    for (const [kind, id] of [
      ['device', 'acme.relay'],
      ['acme.thing', 'acme.one'],
    ] as const) {
      registry.has(kind, id);
      registry.list(kind);
      registry.locate(kind, id);
    }
    expect(log.imports).toEqual([]);

    // the counter does count
    await registry.resolve('acme.thing', 'acme.one');
    expect([...log.imports].sort()).toEqual(['acme.thing', 'acme.thing acme.one']);
  });

  it('[04 §11] locate gives the package, its version and root without importing', async () => {
    const f = await make([relay]);

    expect(f.registry.locate('device', 'acme.relay')).toStrictEqual({
      package: f.package,
      version: f.version,
      root: f.root,
    });
    expect(f.log.imports).toEqual([]);
  });

  it('[04 §6.2] a broken plugin nobody uses costs nothing', async () => {
    const { registry, log } = await make([
      relay,
      { kind: 'device', id: 'acme.broken', source: `throw new Error('boom');\n` },
    ]);

    await expect(registry.resolve('device', 'acme.relay')).resolves.toBeDefined();
    expect(log.imports).not.toContain('device acme.broken');
  });

  it('[04 §11] resolve twice calls the factory once', async () => {
    const { registry, log } = await make([relay]);

    const first = await registry.resolve('device', 'acme.relay');
    const second = await registry.resolve('device', 'acme.relay');

    expect(second).toBe(first);
    expect(log.factories).toEqual(['device acme.relay']);
  });

  it('[04 §6.2] the same id under two kinds is two plugins', async () => {
    const { registry, log } = await make([
      { kind: 'device', id: 'acme.wm' },
      { kind: 'driver', id: 'acme.wm' },
    ]);

    const device = await registry.resolve('device', 'acme.wm');
    const driver = await registry.resolve('driver', 'acme.wm');

    expect(driver).not.toBe(device);
    expect([...log.factories].sort()).toEqual(['device acme.wm', 'driver acme.wm']);
  });
});

describe('[04] registry: resolve', () => {
  it('[04 §6.2] the KindDefinition is loaded from `defines`, once per kind', async () => {
    const { registry, log } = await make(
      [
        { kind: 'acme.thing', id: 'acme.one' },
        { kind: 'acme.thing', id: 'acme.two' },
        { kind: 'acme.other', id: 'acme.three' },
      ],
      [{ name: 'acme.thing', export: 'thingKind' }, { name: 'acme.other' }],
    );

    await registry.resolve('acme.thing', 'acme.one');
    await registry.resolve('acme.thing', 'acme.two');

    expect(log.imports.filter((i) => i === 'acme.thing')).toHaveLength(1);
    expect(log.imports).not.toContain('acme.other');
    expect(log.guards.map((g) => [g.kind, g.id])).toEqual([
      ['acme.thing', 'acme.one'],
      ['acme.thing', 'acme.two'],
    ]);
  });

  it('[04 §6.2] a kind with `keptOutside` in its definition and its `defines` entry resolves', async () => {
    const { registry } = await make(
      [{ kind: 'acme.thing', id: 'acme.one' }],
      [{ name: 'acme.thing', keptOutside: true, members: `keptOutside: true,` }],
    );

    await expect(registry.resolve('acme.thing', 'acme.one')).resolves.toEqual({
      meta: { label: { en: 'acme.one' } },
    });
  });

  it('[04 §6.2] the module’s `export` is used; left out, `default`', async () => {
    const source = `const meta = (en) => ({ meta: { label: { en } } });
export const Named = () => meta('named');
export default () => meta('default');
`;
    const { registry } = await make([
      { kind: 'device', id: 'acme.named', source, export: 'Named' },
      { kind: 'device', id: 'acme.plain', source },
    ]);

    await expect(registry.resolve('device', 'acme.named')).resolves.toEqual({
      meta: { label: { en: 'named' } },
    });
    await expect(registry.resolve('device', 'acme.plain')).resolves.toEqual({
      meta: { label: { en: 'default' } },
    });
  });

  it('[04 §6.2] the guard gets the factory’s result and the manifest id; resolve gives what it returns', async () => {
    const { registry, log } = await make(
      [
        {
          kind: 'acme.thing',
          id: 'acme.one',
          factory: `() => ({ meta: { label: { en: 'One' } }, raw: true })`,
        },
      ],
      [{ name: 'acme.thing', members: `guard: (mod, id) => ({ ...mod, checked: id }),` }],
    );

    await expect(registry.resolve('acme.thing', 'acme.one')).resolves.toEqual({
      meta: { label: { en: 'One' } },
      raw: true,
      checked: 'acme.one',
    });
    expect(log.factories).toEqual(['acme.thing acme.one']);
  });

  it.each([
    ['no `meta`', `() => ({})`],
    ['a `meta` without `label`', `() => ({ meta: { description: { en: 'x' } } })`],
  ])('[04 §11] a plugin with %s is rejected', async (_name, factory) => {
    const { registry } = await make([{ kind: 'device', id: 'acme.mute', factory }]);

    await expect(registry.resolve('device', 'acme.mute')).rejects.toThrow();
  });

  it('[04 §5.1] `metaOf` of the kind replaces `p.meta` for the label check', async () => {
    const { registry } = await make(
      [
        { kind: 'acme.thing', id: 'acme.named', factory: `() => ({ name: 'Named' })` },
        {
          kind: 'acme.thing',
          id: 'acme.nameless',
          factory: `() => ({ meta: { label: { en: 'not asked' } } })`,
        },
      ],
      [
        {
          name: 'acme.thing',
          members: `metaOf: (p) => (p.name === undefined ? {} : { label: { en: p.name } }),`,
        },
      ],
    );

    await expect(registry.resolve('acme.thing', 'acme.named')).resolves.toEqual({ name: 'Named' });
    await expect(registry.resolve('acme.thing', 'acme.nameless')).rejects.toThrow();
  });

  it('[04 §11] an export whose own id differs from the manifest’s is rejected by the guard', async () => {
    const own = (kind: string) => `() => ({ kind: '${kind}', meta: { label: { en: 'x' } } })`;
    const { registry, log } = await make([
      { kind: 'device', id: 'acme.same', factory: own('acme.same') },
      { kind: 'device', id: 'acme.mine', factory: own('acme.theirs') },
    ]);

    await expect(registry.resolve('device', 'acme.same')).resolves.toBeDefined();
    await expect(registry.resolve('device', 'acme.mine')).rejects.toThrow();
    expect(log.guards.map((g) => g.id)).toEqual(['acme.same', 'acme.mine']);
  });
});

describe('[04] registry: describe', () => {
  const unit = () => Values.struct({ unit: Values.string() }).schema;
  const baud = () => Values.struct({ baud: Values.string() }).schema;

  /** A plugin with a `config` value type and a schema for a form of its kind. */
  const configurable = `({ Values }) => ({
  meta: { label: { en: 'Configurable' } },
  config: Values.struct({ unit: Values.string() }),
  settings: Values.struct({ baud: Values.string() }).schema,
})`;

  it('[04 §6.2] meta comes from metaOf(p) and forms from kind.forms(p)', async () => {
    const { registry } = await make(
      [{ kind: 'acme.thing', id: 'acme.one', factory: configurable }],
      [
        {
          name: 'acme.thing',
          members: `metaOf: () => ({ label: { en: 'From the kind' }, docsUrl: 'https://example.com' }),
forms: (p) => ({ settings: p.settings }),`,
        },
      ],
    );

    const description = await registry.describe('acme.thing', 'acme.one');

    expect(description.meta).toEqual({
      label: { en: 'From the kind' },
      docsUrl: 'https://example.com',
    });
    expect(description.forms).toEqual({ settings: baud() });
  });

  it.each(['driver', 'api'])('[04 §6.2] a `%s` plugin has the `config` form', async (kind) => {
    const { registry } = await make([{ kind, id: 'acme.one', factory: configurable }]);

    await expect(registry.describe(kind, 'acme.one')).resolves.toEqual({
      meta: { label: { en: 'Configurable' } },
      forms: { config: unit() },
    });
  });

  it('[04 §6.2] a nestable kind adds `config` to the forms of the kind', async () => {
    const { registry } = await make(
      [{ kind: 'acme.nested', id: 'acme.one', factory: configurable }],
      [
        {
          name: 'acme.nested',
          members: `nestable: true, forms: (p) => ({ settings: p.settings }),`,
        },
      ],
    );

    const { forms } = await registry.describe('acme.nested', 'acme.one');

    expect(forms).toEqual({ settings: baud(), config: unit() });
  });

  it('[04 §6.2] another kind adds no `config`; a kind without `forms` gives empty forms', async () => {
    const { registry } = await make(
      [
        { kind: 'acme.thing', id: 'acme.one', factory: configurable },
        { kind: 'device', id: 'acme.relay', factory: configurable },
      ],
      [{ name: 'acme.thing' }],
    );

    await expect(registry.describe('acme.thing', 'acme.one')).resolves.toEqual({
      meta: { label: { en: 'Configurable' } },
      forms: {},
    });
    await expect(registry.describe('device', 'acme.relay')).resolves.toMatchObject({ forms: {} });
  });

  it('[04 §6.2] describe of a failing plugin rejects', async () => {
    const { registry } = await make([broken]);

    await expect(registry.describe('device', 'acme.broken')).rejects.toThrow();
  });

  it('[04 §6.2] a registry of an empty manifest has nothing', () => {
    const registry = createPluginRegistry({ kinds: new Map(), plugins: new Map() }, hostKits);

    expect(registry.has('device', 'acme.relay')).toBe(false);
    expect(registry.list('device')).toEqual([]);
  });
});
