import { describe, expect, it, onTestFinished } from 'vitest';

import {
  addUnit,
  boot,
  definition,
  idOf,
  manual,
  ratedDefinition,
  type DefinitionFile,
  type Rig,
} from './testing/onboard-fixtures.js';

/** A rig with these definitions written and one unit each, from unit 1. */
async function start(...definitions: readonly DefinitionFile[]): Promise<Rig> {
  const rig = await boot();
  onTestFinished(() => rig.dispose());
  for (const [i, file] of definitions.entries()) {
    await rig.writeDefinition(file);
    addUnit(rig.tx, i + 1);
  }
  return rig;
}

const UNREACHABLE = { error: 'unreachable' };

/** `$introspect` of the driver. `groups` is absent when the driver defines none (09 §4). */
async function introspection(rig: Rig) {
  const body = await rig.get('$introspect');
  if (typeof body !== 'object' || body === null || !('devices' in body)) {
    throw new Error(`$introspect: ${JSON.stringify(body)}`);
  }
  return { devices: body.devices, groups: 'groups' in body ? body.groups : undefined };
}

/** The time between the reads of the block at `address`. */
function periods(rig: Rig, address: number): readonly number[] {
  const at = rig.tx.calls
    .filter((call) => call.method === 'readHoldingRegisters' && call.address === address)
    .map((call) => call.at);
  // Rounded: differences of the fake clock's times carry floating-point noise.
  return at.slice(1, 3).map((time, i) => Math.round(time - (at[i] ?? 0)));
}

const attemptsOf = (rig: Rig, unit: number): readonly number[] =>
  rig.attempts.filter((attempt) => attempt.unit === unit).map(({ at }) => at);

describe('the `onboard` driver', () => {
  it("[14 §8] each definition is loaded with `loadDefinition` of the kit's `modbus`", async () => {
    const rig = await start(definition('box'), definition('other'));

    await rig.configure(manual(['box', 'other']));

    expect(rig.loads.map(({ id }) => id).sort()).toEqual([idOf('box'), idOf('other')]);
    for (const { deps } of rig.loads) {
      expect(deps.plugins).toBe(rig.ctx.plugins);
      expect(deps.configDir).toBe(rig.configDir);
    }
  });

  it('[14 §10] an id with no definition rejects `configure()` before `open()`', async () => {
    const rig = await start(definition('box'));

    await expect(rig.configure(manual(['box', 'absent']))).rejects.toThrow(idOf('absent'));
    expect(rig.opened()).toBe(0);
  });

  it.each([
    ['its schema', { blocks: 'none' }],
    ['the device types', { features: [{ kind: 'acme.unknown', count: 1 }] }],
  ])(
    '[14 §6] a definition that fails the check of %s rejects `configure()` before `open()`',
    async (_, changes) => {
      const rig = await start(definition('box'), definition('broken', changes));

      // The sound definition alone is accepted.
      await rig.configure(manual(['box']));
      const opened = rig.opened();

      await expect(rig.configure(manual(['box', 'broken']))).rejects.toThrow();
      expect(rig.opened()).toBe(opened);
    },
  );

  it('[12 §10] a handshake name that is no plugin rejects `configure()` before `open()`', async () => {
    const rig = await start(definition('box'), definition('typo', { handshake: 'acme.typo' }));

    // The sound definition alone is accepted.
    await rig.configure(manual(['box']));
    const opened = rig.opened();

    await expect(rig.configure(manual(['box', 'typo']))).rejects.toThrow('acme.typo');
    expect(rig.opened()).toBe(opened);
    expect(rig.tx.calls).toEqual([]);
  });

  it('[12 §10] `handshake: none` is accepted and the unit answers', async () => {
    const rig = await start(definition('box', { handshake: 'none' }));

    await rig.run(manual(['box']));
    await rig.advance(1000);

    expect(await rig.get('1.acme.flag.01')).toBe(true);
    expect(rig.attempts).toEqual([]);
  });

  it('[14 §2] `source: manual`: the transport gets the configured host, port and limits', async () => {
    const rig = await start(definition('box'));
    const transport = {
      kind: 'modbus-tcp',
      host: '10.0.0.7',
      port: 1502,
      timeoutMs: 300,
      maxFailures: 7,
      probeMs: 4000,
    };

    await rig.run({
      source: 'manual',
      transport,
      devices: [{ unit: 1, definition: idOf('box') }],
    });

    expect(rig.transports).toMatchObject([transport]);
    expect(rig.opened()).toBe(1);
  });

  it('[14 §7] `devices: []`: `configure()` succeeds, no unit is bound', async () => {
    const rig = await start();

    await rig.run(manual([]));
    await rig.advance(10_000);

    expect((await introspection(rig)).devices).toEqual([]);
    expect(rig.tx.calls).toEqual([]);
  });

  it('[14 §10] census mismatch: the unit is listed, `GET` answers `unreachable`', async () => {
    const rig = await start(definition('box'));
    rig.tx.unit(1).holdingRegisters.set(1001, 3);

    await rig.run(manual(['box']));
    await rig.advance(1000);

    expect((await introspection(rig)).devices).toContainEqual(
      expect.objectContaining({ tail: '1.acme.flag.01' }),
    );
    expect(await rig.get('1.acme.flag.01')).toEqual(UNREACHABLE);
  });

  it('[14 §6] `SET` on a unit that failed its handshake answers `unreachable`', async () => {
    const rig = await start(definition('box'));
    rig.tx.unit(1).holdingRegisters.set(1001, 3);
    await rig.run(manual(['box']));
    await rig.advance(1000);

    const res = await rig.request('SET', '1.acme.flag.01', false);

    expect(res).toMatchObject({ ok: false, error: { kind: 'unreachable' } });
    expect(rig.tx.unit(1).holdingRegisters.get(100)).toBe(1);
  });

  it('[14 §10] once the handshake can succeed, the unit answers without a restart', async () => {
    const rig = await start(definition('box'));
    rig.tx.unit(1).holdingRegisters.set(1001, 3);
    await rig.run(manual(['box']));
    await rig.advance(1000);
    expect(await rig.get('1.acme.flag.01')).toEqual(UNREACHABLE);

    rig.tx.unit(1).holdingRegisters.set(1001, 4);
    await rig.advance(5000);
    await rig.advance(1000);

    expect(await rig.get('1.acme.flag.01')).toBe(true);
  });

  it('[14 §6] the handshake is retried every 5 s until it succeeds', async () => {
    const rig = await start(definition('box'));
    rig.tx.unit(1).holdingRegisters.set(1001, 3);
    await rig.run(manual(['box']));
    expect(attemptsOf(rig, 1)).toEqual([0]);

    await rig.advance(4999);
    expect(attemptsOf(rig, 1)).toEqual([0]);
    await rig.advance(1);
    await rig.advance(5000);
    expect(attemptsOf(rig, 1)).toEqual([0, 5000, 10_000]);

    rig.tx.unit(1).holdingRegisters.set(1001, 4);
    await rig.advance(5000);
    await rig.advance(20_000);
    expect(attemptsOf(rig, 1)).toHaveLength(4);
  });

  it('[14 §6] one loop per unit: a slow, failing unit does not hold another', async () => {
    const rig = await start(definition('box'), definition('other'));
    const slow = rig.tx.unit(1);
    slow.holdingRegisters.set(1001, 3);
    slow.delay(60_000);

    await rig.run(manual(['box', 'other']));
    await rig.advance(1000);

    expect(await rig.get('2.acme.flag.01')).toBe(true);
    expect(attemptsOf(rig, 2)).toHaveLength(1);
    // Lets the pending read end, so `stop()` has nothing to wait for.
    await rig.advance(60_000);
  });

  it('[14 §10] a rate with no default and no override rejects `configure()`, naming it', async () => {
    const rig = await start(ratedDefinition('box', ['turbo']));

    await expect(rig.configure(manual(['box']))).rejects.toThrow('turbo');
  });

  it('[14 §8] default rates: fast 100, medium 500, slow 5000 ms', async () => {
    const rig = await start(ratedDefinition('box', ['fast', 'medium', 'slow']));
    for (const address of [101, 102]) rig.tx.unit(1).holdingRegisters.set(address, 0);

    await rig.run(manual(['box']));
    await rig.advance(11_000);

    expect(periods(rig, 100)).toEqual([100, 100]);
    expect(periods(rig, 101)).toEqual([500, 500]);
    expect(periods(rig, 102)).toEqual([5000, 5000]);
  });

  it('[14 §8] `rates` overrides only the names it names', async () => {
    const rig = await start(ratedDefinition('box', ['fast', 'medium', 'slow', 'turbo']));
    for (const address of [101, 102, 103]) rig.tx.unit(1).holdingRegisters.set(address, 0);

    await rig.run(manual(['box'], { fast: 200, turbo: 50 }));
    await rig.advance(11_000);

    expect(periods(rig, 100)).toEqual([200, 200]);
    expect(periods(rig, 101)).toEqual([500, 500]);
    expect(periods(rig, 102)).toEqual([5000, 5000]);
    expect(periods(rig, 103)).toEqual([50, 50]);
  });

  it('[14 §10] two units with the same kind bind, each under its `<unit>.` tail', async () => {
    const rig = await start(definition('box'), definition('other'));
    rig.tx.unit(2).holdingRegisters.set(100, 0);

    await rig.run(manual(['box', 'other']));
    await rig.advance(1000);

    expect(await rig.get('1.acme.flag.01')).toBe(true);
    expect(await rig.get('2.acme.flag.01')).toBe(false);
  });

  it('[14 §10] `<unit>.typeInfo` answers while the handshake of the unit is failing', async () => {
    const rig = await start(definition('box'));
    rig.tx.unit(1).gone();

    await rig.run(manual(['box']));

    expect(await rig.get('1.typeInfo')).toMatchObject({
      definition: idOf('box'),
      vendor: 'acme',
      device: 'box',
      name: 'Acme box',
    });
  });

  it('[14 §8] the group of a unit is labelled `Section <unit> · <definition name>`', async () => {
    const rig = await start(definition('box'), definition('other'));

    await rig.run(manual(['box', 'other']));

    const { groups } = await introspection(rig);
    for (const [unit, label] of [
      ['1', 'Section 1 · Acme box'],
      ['2', 'Section 2 · Acme other'],
    ] as const) {
      expect(groups).toHaveProperty([unit, 'label']);
      expect(JSON.stringify(Reflect.get(Object(groups), unit))).toContain(label);
    }
  });

  it('[14 §8] after `stop()`: no more scans or handshake attempts, the transport is closed', async () => {
    const rig = await start(definition('box'), definition('other'));
    rig.tx.unit(2).holdingRegisters.set(1001, 3);
    await rig.run(manual(['box', 'other']));
    await rig.advance(1000);

    await rig.stop();
    const calls = rig.tx.calls.length;
    const attempts = rig.attempts.length;
    await rig.advance(20_000);

    expect(rig.tx.calls).toHaveLength(calls);
    expect(rig.attempts).toHaveLength(attempts);
    expect(rig.closed()).toBe(1);
  });
});
