import { describe, expect, it, onTestFinished } from 'vitest';

import {
  addUnit,
  bit,
  block,
  boot,
  definition,
  idOf,
  line,
  type DefinitionFile,
  type Rig,
} from './testing/modbus-io-fixtures.js';

async function start(...definitions: readonly DefinitionFile[]): Promise<Rig> {
  const rig = await boot();
  onTestFinished(() => rig.dispose());
  for (const [i, file] of definitions.entries()) {
    await rig.writeDefinition(file);
    addUnit(rig.tx, i + 1);
  }
  return rig;
}

const untouched = (rig: Rig): void => {
  expect(rig.opened()).toBe(0);
  expect(rig.tx.calls).toEqual([]);
};

const both = line([
  [1, 'box'],
  [2, 'broken'],
]);

describe('`configure()` of the `modbus-io` driver', () => {
  it('[15 §11] an unresolvable `definition` rejects before any transport call, naming it', async () => {
    const rig = await start(definition('box'));

    await expect(rig.configure(both)).rejects.toThrow(idOf('broken'));
    untouched(rig);
  });

  it('[15 §11] an unresolvable `handshake` rejects before any transport call, naming it', async () => {
    const rig = await start(definition('box'), definition('broken', { handshake: 'acme.absent' }));

    await expect(rig.configure(both)).rejects.toThrow('acme.absent');
    untouched(rig);
  });

  it('[15 §11] an unresolvable custom `kind` rejects before any transport call, naming it', async () => {
    const rig = await start(
      definition('box'),
      definition('broken', { features: [{ kind: 'acme.unknown', count: 1 }] }),
    );

    await expect(rig.configure(both)).rejects.toThrow('acme.unknown');
    untouched(rig);
  });

  it('[15 §11] a custom binder that does not load rejects before any transport call', async () => {
    const rig = await start(definition('box'));
    rig.ctx.plugins.addFailing(
      'modbus-binder',
      'acme.flag',
      new Error('modbus-binder "acme.flag" does not load'),
    );

    await expect(rig.configure(line([[1, 'box']]))).rejects.toThrow('acme.flag');
    untouched(rig);
  });

  // A package that fails to load may throw anything, and its value need not say what it was. The
  // registry resolves to what was added, so a thenable makes `resolve` reject with the string.
  const failsToLoad = {
    then: (_: unknown, reject: (reason: string) => void): void => {
      reject('not today');
    },
  };

  const failingPlugins: [string, string, Record<string, unknown>][] = [
    ['modbus-binder', 'acme.flag', {}],
    ['modbus-handshake', 'acme.foreign', { handshake: 'acme.foreign' }],
  ];

  it.each(failingPlugins)(
    '[15 §9] a %s that fails with a non-`Error` rejects before any transport call, naming the definition',
    async (pluginKind, name, changes) => {
      const rig = await start(definition('box', changes));
      rig.ctx.plugins.add(pluginKind, name, failsToLoad);

      await expect(rig.configure(line([[1, 'box']]))).rejects.toThrow(idOf('box'));
      untouched(rig);
    },
  );

  it.each(failingPlugins)(
    '[15 §11] the rejection of a %s that does not load names it, whatever it threw',
    async (pluginKind, name, changes) => {
      const rig = await start(definition('box', changes));
      rig.ctx.plugins.add(pluginKind, name, failsToLoad);

      await expect(rig.configure(line([[1, 'box']]))).rejects.toThrow(name);
    },
  );

  it('[02 §6] `stop()` after a rejected `configure()` resolves', async () => {
    const rig = await start(definition('box'));
    await expect(rig.configure(both)).rejects.toThrow();

    await expect(rig.stop()).resolves.toBeUndefined();
    expect(rig.tx.calls).toEqual([]);
  });

  it('[15 §5] an unresolved rate name is fatal at `configure()`, naming it', async () => {
    const rig = await start(
      definition('box', { blocks: [block('io', 'holdingReg', 100, 1, 'turbo')] }),
    );

    await expect(rig.configure(line([[1, 'box']]))).rejects.toThrow('turbo');
    expect(rig.tx.calls).toEqual([]);
  });

  it('[15 §8] a plugin id is loaded from its `hw-definition` plugin', async () => {
    const rig = await start();
    const id = 'modbus/acme/plugged';
    await rig.addPlugin({ ...definition('plugged'), id, name: 'Acme plugged' });
    addUnit(rig.tx, 3);

    await rig.run(line([], { devices: [{ unit: 3, definition: id }] }));
    await rig.advance(1000);

    expect(await rig.get('3.typeInfo')).toMatchObject({ definition: id, name: 'Acme plugged' });
    expect(await rig.get('3.acme.flag.01')).toBe(true);
  });

  it('[15 §8] a `custom/` id is loaded from `hw_definitions/` under `ctx.configDir`', async () => {
    const rig = await start(
      definition('box', { features: [{ kind: 'acme.flag', count: 1, value: bit(100) }] }),
    );

    await rig.run(line([[1, 'box']]));
    await rig.advance(1000);

    expect(await rig.get('1.typeInfo')).toMatchObject({ definition: idOf('box') });
    expect(await rig.get('1.acme.flag.01')).toBe(true);
    expect(rig.opened()).toBe(1);
  });
});
