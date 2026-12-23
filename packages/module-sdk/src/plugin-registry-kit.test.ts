import { afterEach, describe, expect, it } from 'vitest';

import { deviceKindDefinition } from './device-kind-definition.js';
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

/** A kind with an owner kit of one namespace, named after it. */
const withKit = (name: string, namespace: string): KindSpec => ({
  name,
  members: `kit: (plugins) => {
  log.ownerKits.push('${name}');
  return { ${namespace}: { load: (id) => plugins.resolve('device', id) } };
},`,
});

const label = `meta: { label: { en: 'x' } }`;
const keysOf = (kit: object | undefined): readonly string[] => Object.keys(kit ?? {}).sort();

describe('[04] registry: kit', () => {
  it('[04 §11] a factory gets `Values` and a working `plugins`', async () => {
    const { registry, log } = await make([
      { kind: 'device', id: 'acme.relay' },
      { kind: 'device', id: 'acme.user' },
    ]);

    await registry.resolve('device', 'acme.user');
    const kit = log.kits['device acme.user'];

    expect(kit?.Values).toBe(Values);
    expect(kit?.plugins.has('device', 'acme.relay')).toBe(true);
    expect([...(kit?.plugins.list('device') ?? [])].sort()).toEqual(['acme.relay', 'acme.user']);
    await expect(kit?.plugins.resolve('device', 'acme.relay')).resolves.toBe(
      await registry.resolve('device', 'acme.relay'),
    );
  });

  it('[04 §11] a factory gets the owner kit of its own kind and nothing of another', async () => {
    const { registry, log } = await make(
      [
        { kind: 'acme.a', id: 'acme.one' },
        { kind: 'acme.b', id: 'acme.two' },
      ],
      [withKit('acme.a', 'alpha'), withKit('acme.b', 'beta')],
    );

    await registry.resolve('acme.a', 'acme.one');
    await registry.resolve('acme.b', 'acme.two');

    expect(keysOf(log.kits['acme.a acme.one'])).toEqual(['Values', 'alpha', 'plugins']);
    expect(keysOf(log.kits['acme.b acme.two'])).toEqual(['Values', 'beta', 'plugins']);
  });

  it('[04 §5.1a] a kind other than `driver` and `api` gets nothing of HostKits', async () => {
    const { registry, log } = await make(
      [
        { kind: 'device', id: 'acme.relay' },
        { kind: 'acme.a', id: 'acme.one' },
      ],
      [withKit('acme.a', 'alpha')],
    );

    await registry.resolve('device', 'acme.relay');
    await registry.resolve('acme.a', 'acme.one');

    for (const at of ['device acme.relay', 'acme.a acme.one']) {
      for (const namespace of ['driverKit', 'modbus', 'line', 'ws']) {
        expect(log.kits[at]).toBeDefined();
        expect(log.kits[at]).not.toHaveProperty(namespace);
      }
    }
  });

  it('[04 §5.1a] a kind without `kit` gets CoreKit only', async () => {
    const { registry, log } = await make(
      [{ kind: 'acme.plain', id: 'acme.one' }],
      [{ name: 'acme.plain' }],
    );

    await registry.resolve('acme.plain', 'acme.one');

    expect(keysOf(log.kits['acme.plain acme.one'])).toEqual(['Values', 'plugins']);
  });

  it('[04 §5.1] kit(plugins) is built once per process and its `plugins` resolves', async () => {
    const uses = `async ({ alpha }) => ({ ${label}, relay: await alpha.load('acme.relay') })`;
    const { registry, log } = await make(
      [
        { kind: 'device', id: 'acme.relay' },
        { kind: 'acme.a', id: 'acme.one', factory: uses },
        { kind: 'acme.a', id: 'acme.two', factory: uses },
      ],
      [withKit('acme.a', 'alpha')],
    );

    const [one, two] = await Promise.all([
      registry.resolve<{ relay: unknown }>('acme.a', 'acme.one'),
      registry.resolve<{ relay: unknown }>('acme.a', 'acme.two'),
    ]);

    const relay = await registry.resolve('device', 'acme.relay');
    expect(one.relay).toBe(relay);
    expect(two.relay).toBe(relay);
    expect(log.ownerKits).toEqual(['acme.a']);
  });
});

describe('[04] registry: kit of the module-sdk kinds', () => {
  it.each([
    ['driver', hostKits.driver, ['driverKit', 'line', 'modbus']],
    ['api', hostKits.api, ['ws']],
  ] as const)(
    '[04 §11] a `%s` factory gets CoreKit and its namespaces of HostKits, nothing else',
    async (kind, namespaces, names) => {
      const { registry, log } = await make([{ kind, id: 'acme.one' }]);

      await registry.resolve(kind, 'acme.one');
      const kit = log.kits[`${kind} acme.one`];

      expect(keysOf(kit)).toEqual(['Values', 'plugins', ...names].sort());
      for (const name of names) expect(kit?.[name]).toBe(Reflect.get(namespaces, name));
    },
  );

  it('[04 §11] a `device` factory gets CoreKit and the six builders, nothing of HostKits', async () => {
    // the fixture modules import nothing of the host, so the real definition is handed over
    const global = 'kapsleDeviceKindDefinition';
    Reflect.set(globalThis, global, deviceKindDefinition);
    removals.push(() => Promise.resolve(void Reflect.deleteProperty(globalThis, global)));
    const fixture = await createRegistryFixture(
      [{ kind: 'device', id: 'acme.relay' }],
      [],
      [{ name: 'device', source: `export default globalThis.${global};\n` }],
    );
    removals.push(fixture.remove);
    // the real guard wants a DeviceType, which the default factory is not; only the kit matters
    await fixture.registry.resolve('device', 'acme.relay').catch(() => undefined);

    expect(keysOf(fixture.log.kits['device acme.relay'])).toEqual([
      'Values',
      'channel',
      'device',
      'method',
      'optional',
      'plugins',
      'polled',
      'reading',
    ]);
  });
});

describe('[04] registry: factory', () => {
  it('[04 §11] a factory is called once, also when asked at the same time and by another', async () => {
    const { registry, log } = await make([
      { kind: 'device', id: 'acme.relay' },
      {
        kind: 'device',
        id: 'acme.user',
        factory: `async ({ plugins }) => ({ ${label}, relay: await plugins.resolve('device', 'acme.relay') })`,
      },
    ]);

    const [first, user, second] = await Promise.all([
      registry.resolve('device', 'acme.relay'),
      registry.resolve<{ relay: unknown }>('device', 'acme.user'),
      registry.resolve('device', 'acme.relay'),
    ]);

    expect(second).toBe(first);
    expect(user.relay).toBe(first);
    expect(log.factories.filter((f) => f === 'device acme.relay')).toHaveLength(1);
  });

  it('[04 §5.1a] a factory gets another plugin’s object from `plugins`: the same object', async () => {
    const { registry, log } = await make(
      [
        { kind: 'device', id: 'acme.relay' },
        {
          kind: 'acme.a',
          id: 'acme.one',
          factory: `async ({ plugins }) => ({ ${label}, relay: await plugins.resolve('device', 'acme.relay') })`,
        },
      ],
      [{ name: 'acme.a' }],
    );
    const relay = await registry.resolve('device', 'acme.relay');

    const one = await registry.resolve<{ relay: unknown }>('acme.a', 'acme.one');

    expect(one.relay).toBe(relay);
    expect(log.factories).toEqual(['device acme.relay', 'acme.a acme.one']);
  });

  it('[04 §11] an async factory is awaited', async () => {
    const { registry, log } = await make([
      {
        kind: 'device',
        id: 'acme.slow',
        factory: `async () => { await null; return { ${label}, ready: true }; }`,
      },
    ]);

    await expect(registry.resolve('device', 'acme.slow')).resolves.toEqual({
      meta: { label: { en: 'x' } },
      ready: true,
    });
    expect(log.guards.map((g) => g.mod)).toEqual([{ meta: { label: { en: 'x' } }, ready: true }]);
  });
});
