import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';

import {
  createKit,
  millis,
  type ChannelType,
  type DeviceType,
  type MethodType,
  type OptionalEndpointType,
  type ReadingType,
  type Value,
} from '@kapsle/module-sdk';
import type { FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { MODBUS_EXCEPTION_KINDS } from '../modbus-exception-kind.js';
import type { FakeUnit } from '../testing/fake-modbus-transport.js';
import {
  block,
  boot,
  bound,
  command,
  definition,
  emitted,
  flag,
  get,
  load,
  nextScan,
  RATE,
  RATES,
  request,
  scanned,
  writes,
} from '../testing/hw-fixtures.js';
import { binderKind } from './binder-kind.js';
import { handshakeKind } from './handshake-kind.js';
import type { ModbusKindBinder } from './modbus-kind-binder.js';

const coil = (addr: number) => ({ coil: { addr } });
const BLOCKS = [block('io', 'coil', 0, 16)];
/** A coil outside `BLOCKS`: no scan takes a fault planned on it. */
const SAVE = 20;
const flags = (count: number, at = 0, more: Record<string, Value> = {}) => ({
  kind: 'acme.flag',
  count,
  value: coil(at),
  ...more,
});

const seed = (unit: number) => ({
  unit,
  coils: Object.fromEntries(Array.from({ length: 16 }, (_, at) => [at, false])),
});

/** The full `$introspect` of the driver. */
async function introspection(ctx: Parameters<typeof get>[0]) {
  const body = await get(ctx, '$introspect');
  if (typeof body !== 'object' || body === null || !('devices' in body)) {
    throw new Error(`$introspect: ${JSON.stringify(body)}`);
  }
  return body;
}

describe('tails and labels', () => {
  it('[12 §4] two features of one kind number `.01`… on in YAML order', async () => {
    const def = definition([flags(2, 0), flags(1, 5), flags(2, 8)], BLOCKS);
    const { kit, ctx, tx } = await scanned(def, (t) => {
      t.unit(1, seed(1));
    });

    const tails = kit.list().map((each) => each.tail);

    expect(tails.filter((each) => each.includes('flag'))).toEqual(
      [1, 2, 3, 4, 5].map((nn) => `1.acme.flag.0${String(nn)}`),
    );
    tx.unit(1).coils.set(5, true);
    await nextScan(ctx);
    expect(await get(ctx, '1.acme.flag.03')).toBe(true);
  });

  it('[12 §4] a `count: 1` feature still binds `.01`', async () => {
    const { kit } = await bound(definition([flags(1)], BLOCKS), () => undefined);

    expect(kit.list().map((each) => each.tail)).toContain('1.acme.flag.01');
  });

  it('[12 §4] `label` renders `{unit}` and `{n}`; `labels` list; none binds without', async () => {
    const def = definition(
      [
        flags(2, 0, { label: 'RO{unit}.{n}' }),
        flags(2, 2, { labels: ['AI2.1', 'AI2.2'] }),
        flags(1, 4),
      ],
      BLOCKS,
    );
    const { hw, kit } = await boot();
    hw.bindTypeInfo(2, def, { en: 'Unit 2' });
    hw.bindDefinition(2, await load(hw, def), RATES, { en: 'Unit 2' });

    const labels = kit
      .list()
      .filter((each) => each.kind === 'acme.flag')
      .map((each) => each.label);

    expect(labels).toEqual(['RO2.1', 'RO2.2', 'AI2.1', 'AI2.2', undefined]);
  });
});

describe('groups', () => {
  const GROUPED = definition([flags(1, 0, { group: 'ro' }), flags(1, 1)], BLOCKS, {
    groups: [{ id: 'ro', label: { en: 'Relay outputs' } }],
  });

  it('[12 §4] two units get groups `1`, `1/ro`, `2`, `2/ro`; no `group` → the unit’s', async () => {
    const { ctx, kit, hw } = await boot();
    for (const unit of [1, 2]) {
      hw.bindTypeInfo(unit, GROUPED, { en: `Unit ${String(unit)}` });
      hw.bindDefinition(unit, await load(hw, GROUPED), RATES, { en: `Unit ${String(unit)}` });
    }
    kit.attach();

    expect((await introspection(ctx))['groups']).toMatchObject({
      '1': { label: { en: 'Unit 1' } },
      '1/ro': { label: { en: 'Relay outputs' }, parent: '1' },
      '2': { label: { en: 'Unit 2' } },
      '2/ro': { label: { en: 'Relay outputs' }, parent: '2' },
    });
    const groups = Object.fromEntries(kit.list().map((each) => [each.tail, each.group]));
    expect(groups).toEqual({
      '1.typeInfo': '1',
      '1.acme.flag.01': '1/ro',
      '1.acme.flag.02': '1',
      '2.typeInfo': '2',
      '2.acme.flag.01': '2/ro',
      '2.acme.flag.02': '2',
    });
  });

  it('[12 §4] `typeInfo` is first in its unit and answers before any wire call', async () => {
    const { ctx, kit, hw, tx } = await boot();
    hw.bindTypeInfo(1, GROUPED, { en: 'Unit 1' });
    kit.attach();
    await setImmediate();

    expect(await get(ctx, '1.typeInfo')).toEqual({
      definition: 'custom/modbus/acme/box',
      vendor: 'acme',
      device: 'box',
      name: 'Acme box',
    });
    expect(tx.calls).toEqual([]);
    hw.bindDefinition(1, await load(hw, GROUPED), RATES, { en: 'Unit 1' });
    expect(kit.list()[0]?.tail).toBe('1.typeInfo');
  });

  it('[12 §4] `unbind()` removes devices and level-2 groups, keeps `typeInfo`, stops the scan', async () => {
    const { ctx, kit, tx, binding } = await scanned(GROUPED, (t) => {
      t.unit(1, seed(1));
    });

    binding.unbind();
    const from = tx.calls.length;
    await ctx.clock.advance(millis(5 * RATE));

    expect(kit.list().map((each) => each.tail)).toEqual(['1.typeInfo']);
    expect(Object.keys((await introspection(ctx))['groups'] ?? {})).toEqual(['1']);
    expect(tx.calls.slice(from)).toEqual([]);
  });
});

/** Writes coil 9 on `reset`, and answers the flag as the opposite of its coil. */
function binders() {
  const bind = vi.fn<ModbusKindBinder<typeof command.fields>['bind']>((ctx, feature) => ({
    reset: {
      onCall: async () => {
        const node = feature.channels[0]?.fields['reset'];
        if (node?.type !== 'method') throw new Error('no method node');
        const res = await ctx.tx.writeSingleCoil({
          unitId: ctx.unitId,
          address: node.write.addr,
          value: true,
        });
        return res.ok
          ? { ok: true, result: undefined }
          : { ok: false, kind: 'unreachable', detail: 'not written' };
      },
    },
  }));
  const binder: ModbusKindBinder<typeof command.fields> = { kind: command.kind, bind };
  return { binder, bind };
}

const COMMAND = definition([{ kind: 'acme.command', count: 1, reset: coil(9) }], BLOCKS);

describe('the registry', () => {
  it('[12 §8] a fixture `modbus-binder` resolves and binds `method` fields', async () => {
    const { ctx, kit, hw, tx } = await boot();
    const { binder, bind } = binders();
    ctx.plugins.add('modbus-binder', binder.kind, binder);
    tx.unit(1, seed(1));

    expect(await hw.resolveBinder('acme.command')).toBe(binder);
    const loaded = await hw.resolveDefinition(COMMAND);
    if (!loaded.ok) throw new Error(`rejected: ${JSON.stringify(loaded.issues)}`);
    hw.bindTypeInfo(1, COMMAND, { en: 'Unit 1' });
    const binding = hw.bindDefinition(1, loaded.value, RATES, { en: 'Unit 1' });
    kit.attach();
    binding.markReady();
    const res = await request(ctx, 'CALL', '1.acme.command.01.reset');

    expect(res.ok).toBe(true);
    expect(bind).toHaveBeenCalledOnce();
    expect(bind.mock.calls[0]?.[0].unitId).toBe(1);
    expect(bind.mock.calls[0]?.[2]).toBe(command);
    expect(tx.unit(1).coils.get(9)).toBe(true);
  });

  it('[12 §9] the cache has no value of a write-only address', async () => {
    const { ctx, kit, hw, tx } = await boot();
    const seen: unknown[] = [];
    const binder: ModbusKindBinder<typeof command.fields> = {
      kind: command.kind,
      bind: ({ cache }, feature) => ({
        reset: {
          onCall: () => {
            const node = feature.channels[0]?.fields['reset'];
            if (node?.type !== 'method') throw new Error('no method node');
            cache.patch(node.write, true);
            seen.push(cache.get(node.write));
            return Promise.resolve({ ok: true, result: undefined });
          },
        },
      }),
    };
    ctx.plugins.add('modbus-binder', binder.kind, binder);
    tx.unit(1, seed(1));
    const loaded = await load(hw, COMMAND);
    hw.bindTypeInfo(1, COMMAND, { en: 'Unit 1' });
    const binding = hw.bindDefinition(1, loaded, RATES, { en: 'Unit 1' });
    kit.attach();
    binding.markReady();
    // Block `io` covers coil 9, and it was read: still no value of the write address.
    await ctx.clock.advance(millis(2 * RATE));

    await request(ctx, 'CALL', '1.acme.command.01.reset');

    expect(seen).toEqual([undefined]);
  });

  it('[12 §8] a binder is preferred over the generic walk', async () => {
    const { ctx, kit, hw, tx } = await boot();
    const binder: ModbusKindBinder<typeof flag.fields> = {
      kind: flag.kind,
      bind: () => ({ '@': { onGet: () => true, onSet: (value: boolean) => value } }),
    };
    ctx.plugins.add('modbus-binder', binder.kind, binder);
    const def = definition([flags(1)], BLOCKS);
    const loaded = await hw.resolveDefinition(def);
    if (!loaded.ok) throw new Error(`rejected: ${JSON.stringify(loaded.issues)}`);
    hw.bindTypeInfo(1, def, { en: 'Unit 1' });
    const binding = hw.bindDefinition(1, loaded.value, RATES, { en: 'Unit 1' });
    kit.attach();
    tx.unit(1, seed(1));
    binding.markReady();

    // The walk would write the coil; this binder writes nothing.
    const res = await request(ctx, 'SET', '1.acme.flag.01', false);

    expect(res.ok).toBe(true);
    expect(writes(tx)).toEqual([]);
  });

  it('[12 §8] a kind with no binder takes the generic walk', async () => {
    const { ctx, kit, hw, tx } = await boot();
    const def = definition([flags(1)], BLOCKS);
    tx.unit(1, seed(1));

    const loaded = await hw.resolveDefinition(def);
    if (!loaded.ok) throw new Error(`rejected: ${JSON.stringify(loaded.issues)}`);
    hw.bindTypeInfo(1, def, { en: 'Unit 1' });
    const binding = hw.bindDefinition(1, loaded.value, RATES, { en: 'Unit 1' });
    kit.attach();
    binding.markReady();
    await ctx.clock.advance(millis(2 * RATE));
    const res = await request(ctx, 'SET', '1.acme.flag.01', true);

    expect(res.ok).toBe(true);
    expect(tx.unit(1).coils.get(0)).toBe(true);
  });

  it('[12 §8] the binder guard refuses a wrong shape and a `kind` that differs from the id', () => {
    const binder = { kind: 'acme.command', bind: () => ({}) };

    expect(binderKind.guard(binder, 'acme.command')).toBe(binder);
    for (const wrong of [null, 'x', {}, { kind: 'acme.command' }, { bind: () => ({}) }]) {
      expect(() => binderKind.guard(wrong, 'acme.command')).toThrow('acme.command');
    }
    expect(() => binderKind.guard(binder, 'acme.other')).toThrow('acme.other');
    expect(binderKind.metaOf?.(binder)).toEqual({ label: 'acme.command' });
  });

  it('[12 §2] a kind with no `device` plugin is an `hw.kind` issue naming it', async () => {
    const { ctx, hw } = await boot();
    ctx.plugins.add('modbus-binder', 'acme.ghost', { kind: 'acme.ghost', bind: () => ({}) });

    for (const kind of ['acme.nothing', 'acme.ghost']) {
      const loaded = await hw.resolveDefinition(definition([{ kind, count: 1 }], BLOCKS));

      expect(loaded).toMatchObject({ ok: false, issues: [{ rule: 'hw.kind' }] });
      expect(JSON.stringify(loaded)).toContain(kind);
    }
  });

  it('[12 §3] a `count: 1` section feature binds once, whatever the `count` of the others', async () => {
    const reg = (addr: number) => ({ holdingReg: { addr, encoding: 'uint16' } });
    const def = definition(
      [flags(4), { kind: 'acme.options', count: 1, prescaler: reg(0), cycle: reg(1) }],
      [...BLOCKS, block('config', 'holdingReg', 0, 2)],
    );
    const { kit } = await bound(def, () => undefined);

    const tails = kit.list().filter((each) => each.kind === 'acme.options');

    expect(tails.map((each) => each.tail)).toEqual(['1.acme.options.01']);
  });

  it('[12 §13] `bindDefinition()` without `resolveDefinition()` before it throws', async () => {
    const def = definition([flags(1)], BLOCKS);
    const other = await boot();
    // Resolved by another kit, so this one never learned the types.
    const resolved = await load(other.hw, def);
    const { hw } = await boot();
    hw.bindTypeInfo(1, def, { en: 'Unit 1' });

    expect(() => hw.bindDefinition(1, resolved, RATES, { en: 'Unit 1' })).toThrow();
  });

  it('[15 §5] a rate name the `RateTable` lacks is fatal at bind', async () => {
    const def = definition([flags(1)], [block('io', 'coil', 0, 16, 'medium')]);
    const { hw } = await boot();
    const resolved = await load(hw, def);
    hw.bindTypeInfo(1, def, { en: 'Unit 1' });

    expect(() => hw.bindDefinition(1, resolved, RATES, { en: 'Unit 1' })).toThrow('medium');
  });

  it('[12 §13] `health()` is the transport’s `ModbusHealth` of the unit', async () => {
    const { tx, binding, ctx } = await scanned(definition([flags(1)], BLOCKS), (t) => {
      t.unit(1, seed(1));
    });

    expect(binding.unitId).toBe(1);
    expect(binding.health()).toEqual(tx.health(1));
    tx.unit(1).gone();
    await nextScan(ctx);
    expect(binding.health()).toEqual(tx.health(1));
    expect(binding.health().state).not.toBe('online');
  });

  it('[12 §8] the manifest has both kinds and the `modbus-kit.typeInfo` device', () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );

    expect(manifest).toMatchObject({
      kapsle: { defines: [{ kind: binderKind.kind }, { kind: handshakeKind.kind }] },
    });
    // The list also holds the entries of 11 §6.
    expect(manifest).toHaveProperty(
      'kapsle.contributes',
      expect.arrayContaining([
        expect.objectContaining({ kind: 'device', id: 'modbus-kit.typeInfo' }),
      ]),
    );
  });
});

const { device, channel, method, optional, reading, Values } = createKit('device');

/** As `unipi.sectionWatchdog`: value fields for the walk, `method`s for a binder. */
const dog: DeviceType<{
  readonly enabled: ChannelType<boolean>;
  readonly rebootDetected: ReadingType<boolean>;
  readonly saveConfig: MethodType<void>;
  readonly reset: OptionalEndpointType<MethodType<void>>;
}> = device('acme.dog', {
  enabled: channel(Values.bool(), { subscribe: true }),
  rebootDetected: reading(Values.bool(), { subscribe: true }),
  saveConfig: method('mutates', Values.void),
  reset: optional(method('mutates', Values.void)),
});

const DOG = definition(
  [
    {
      kind: dog.kind,
      count: 1,
      enabled: coil(0),
      rebootDetected: coil(1),
      saveConfig: coil(SAVE),
      reset: coil(SAVE + 1),
    },
  ],
  BLOCKS,
);

const AT = '1.acme.dog.01';

type DogHandlers = ReturnType<ModbusKindBinder<typeof dog.fields>['bind']>;

/** `saveConfig` writes its coil and answers through `outcomeOf`; `more` adds or replaces fields. */
function dogPlugins(more: DogHandlers = {}, save = true) {
  const binder: ModbusKindBinder<typeof dog.fields> = {
    kind: dog.kind,
    bind: (ctx) => ({
      ...(save
        ? {
            saveConfig: {
              onCall: async (_args, { deadline }) =>
                ctx.outcomeOf(
                  await ctx.tx.writeSingleCoil({
                    unitId: ctx.unitId,
                    address: SAVE,
                    value: true,
                    deadline,
                  }),
                ),
            },
          }
        : {}),
      ...more,
    }),
  };
  return (ctx: FakeContext): void => {
    ctx.plugins.add('device', dog.kind, dog);
    ctx.plugins.add('modbus-binder', binder.kind, binder);
  };
}

const dogSeed = (tx: Parameters<Parameters<typeof bound>[1]>[0]): void => {
  tx.unit(1, seed(1));
  tx.unit(1, { coils: { [SAVE]: false, [SAVE + 1]: false } });
};

const dogScanned = (more?: DogHandlers) => scanned(DOG, dogSeed, dogPlugins(more));

describe('binder and walk in one device', () => {
  it('[12 §14] a binder that returns the `method` only binds', async () => {
    const { kit } = await bound(DOG, dogSeed, dogPlugins());

    expect(kit.list().map((each) => each.tail)).toContain(AT);
  });

  it('[12 §14] `GET` of the value fields reads the cache, as without a binder', async () => {
    const { ctx, tx } = await dogScanned();
    tx.unit(1).coils.set(1, true);
    await nextScan(ctx);

    expect(await get(ctx, `${AT}.enabled`)).toBe(false);
    expect(await get(ctx, `${AT}.rebootDetected`)).toBe(true);
  });

  it('[12 §14] `SET` of the `channel` is written by the walk', async () => {
    const { ctx, tx } = await dogScanned();

    const res = await request(ctx, 'SET', `${AT}.enabled`, true);

    expect(res.ok).toBe(true);
    expect(writes(tx)).toMatchObject([{ method: 'writeSingleCoil', address: 0, value: true }]);
    expect(await get(ctx, `${AT}.enabled`)).toBe(true);
  });

  it('[12 §14] a scan sends the events of both value fields', async () => {
    const { ctx, tx } = await dogScanned();
    const from = ctx.messaging.events.length;
    tx.unit(1).coils.set(0, true);
    tx.unit(1).coils.set(1, true);

    await nextScan(ctx);

    expect(emitted(ctx, `${AT}.enabled`, from)).toEqual([true]);
    expect(emitted(ctx, `${AT}.rebootDetected`, from)).toEqual([true]);
  });

  it('[12 §14] a refused `SET` answers `bad-payload`, `detail` names the exception', async () => {
    const { ctx, tx } = await dogScanned();
    tx.unit(1).fail('slave-device-busy', { address: 0 });

    const res = await request(ctx, 'SET', `${AT}.enabled`, true);

    if (res.ok) throw new Error('the SET succeeded');
    expect(res.error.kind).toBe('bad-payload');
    expect(res.error.detail).toContain('slave-device-busy');
  });

  it('[12 §14] the `CALL` reaches the binder', async () => {
    const { ctx, tx } = await dogScanned();

    await request(ctx, 'CALL', `${AT}.saveConfig`);

    expect(writes(tx)).toMatchObject([{ method: 'writeSingleCoil', address: SAVE, value: true }]);
  });

  it('[12 §14] a value field the binder returns never reaches the walk; the others do', async () => {
    const { ctx, tx } = await dogScanned({
      enabled: { onGet: () => true, onSet: (value: boolean) => value },
    });
    tx.unit(1).coils.set(1, true);
    await nextScan(ctx);

    expect(await get(ctx, `${AT}.enabled`)).toBe(true);
    expect((await request(ctx, 'SET', `${AT}.enabled`, false)).ok).toBe(true);
    expect(writes(tx)).toEqual([]);
    expect(await get(ctx, `${AT}.rebootDetected`)).toBe(true);
  });

  it('[12 §14] a required `method` the binder does not return is fatal at bind', async () => {
    await expect(bound(DOG, dogSeed, dogPlugins({}, false))).rejects.toThrow(
      'needs a handler for saveConfig',
    );
  });

  it('[12 §8] an `optional()` `method` the binder does not return: the device binds', async () => {
    const { ctx, kit } = await dogScanned();

    expect(kit.list().map((each) => each.tail)).toContain(AT);
    expect((await request(ctx, 'CALL', `${AT}.reset`)).ok).toBe(false);
  });
});

/** The error of a `CALL` of `saveConfig` whose write fails with `kind`. */
async function failedCall(kind: Parameters<FakeUnit['fail']>[0]) {
  const { ctx, tx } = await dogScanned();
  tx.unit(1).fail(kind, { address: SAVE });
  const res = await request(ctx, 'CALL', `${AT}.saveConfig`);
  if (res.ok) throw new Error('the CALL succeeded');
  return res.error;
}

/** The exceptions that have a row of their own in the table of 12 §7. */
const OWN_ROWS = [
  'gateway-target-device-failed-to-respond',
  'acknowledge',
  'gateway-path-unavailable',
];

describe('a `CALL` of a binder', () => {
  it('[12 §14] a write through `outcomeOf` that succeeds answers `ok`', async () => {
    const { ctx, tx } = await dogScanned();

    const res = await request(ctx, 'CALL', `${AT}.saveConfig`);

    expect(res.ok).toBe(true);
    expect(tx.unit(1).coils.get(SAVE)).toBe(true);
  });

  it.each(['timeout', 'gateway-target-device-failed-to-respond', 'acknowledge'] as const)(
    '[12 §14] `%s` answers `timeout`',
    async (kind) => {
      const error = await failedCall(kind);

      expect(error.kind).toBe('timeout');
      // A plain timeout is no exception, so there is none to name.
      if (kind !== 'timeout') expect(error.detail).toContain(kind);
    },
  );

  it.each(['unreachable', 'gateway-path-unavailable'] as const)(
    '[12 §14] `%s` answers `unreachable`',
    async (kind) => {
      const error = await failedCall(kind);

      expect(error.kind).toBe('unreachable');
      if (kind !== 'unreachable') expect(error.detail).toContain(kind);
    },
  );

  it.each(MODBUS_EXCEPTION_KINDS.filter((kind) => !OWN_ROWS.includes(kind)))(
    '[12 §14] the exception `%s` answers `bad-payload`',
    async (kind) => {
      const error = await failedCall(kind);

      expect(error.kind).toBe('bad-payload');
      expect(error.detail).toContain(kind);
    },
  );

  it('[12 §14] before `markReady()` it answers `unreachable` and sends nothing', async () => {
    const { ctx, tx } = await bound(DOG, dogSeed, dogPlugins());

    const res = await request(ctx, 'CALL', `${AT}.saveConfig`);

    expect(res).toMatchObject({ ok: false, error: { kind: 'unreachable' } });
    expect(tx.calls).toEqual([]);
  });
});
