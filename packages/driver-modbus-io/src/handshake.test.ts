import { describe, expect, it, onTestFinished } from 'vitest';

import {
  addUnit,
  bit,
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

const UNREACHABLE = { error: 'unreachable' };

const two = line([
  [1, 'box'],
  [2, 'other'],
]);

/** Makes unit 1 fail its handshake. */
const mismatched = (rig: Rig): void => {
  rig.tx.unit(1).holdingRegisters.set(1001, 3);
};

const attemptsOf = (rig: Rig, unit: number): readonly number[] =>
  rig.attempts.filter((attempt) => attempt.unit === unit).map(({ at }) => at);

describe('the handshake of each unit of a `modbus-io` line', () => {
  it('[15 §11] a unit with a failing handshake starts no scan loop; its sibling binds and scans', async () => {
    const rig = await start(definition('box'), definition('other'));
    mismatched(rig);

    await rig.run(two);
    await rig.advance(12_000);

    const scans = (unit: number) =>
      rig.tx.calls.filter((call) => call.unitId === unit && call.address === 100).length;
    expect(scans(1)).toBe(0);
    expect(scans(2)).toBeGreaterThan(1);
    expect(await rig.get('2.acme.flag.01')).toBe(true);
    expect(await rig.get('1.acme.flag.01')).toEqual(UNREACHABLE);
  });

  it('[15 §11] `<unit>.typeInfo` answers while the handshake of the unit still fails', async () => {
    const rig = await start(definition('box'));
    rig.tx.unit(1).gone();

    await rig.run(line([[1, 'box']]));
    await rig.advance(6000);

    expect(await rig.get('1.typeInfo')).toMatchObject({
      definition: idOf('box'),
      vendor: 'acme',
      device: 'box',
      name: 'Acme box',
    });
  });

  it('[15 §9] a failed handshake is retried every 5 s, without end; after success the unit answers', async () => {
    const rig = await start(definition('box'));
    mismatched(rig);
    await rig.run(line([[1, 'box']]));
    expect(attemptsOf(rig, 1)).toEqual([0]);

    await rig.advance(4999);
    expect(attemptsOf(rig, 1)).toEqual([0]);
    await rig.advance(1);
    for (let i = 0; i < 99; i += 1) await rig.advance(5000);
    expect(attemptsOf(rig, 1)).toEqual(Array.from({ length: 101 }, (_, i) => 5000 * i));

    rig.tx.unit(1).holdingRegisters.set(1001, 4);
    await rig.advance(5000);
    await rig.advance(20_000);

    expect(attemptsOf(rig, 1)).toHaveLength(102);
    expect(await rig.get('1.acme.flag.01')).toBe(true);
  });

  it.each([
    [
      'silent',
      (rig: Rig) => {
        rig.tx.unit(1).gone();
      },
    ],
    ['mismatched', mismatched],
  ])('[15 §9] a %s unit answers `unreachable` to `GET` and `SET`', async (_, spoil) => {
    const rig = await start(definition('box'));
    spoil(rig);
    await rig.run(line([[1, 'box']]));
    await rig.advance(1000);

    expect(await rig.get('1.acme.flag.01')).toEqual(UNREACHABLE);
    expect(await rig.request('SET', '1.acme.flag.01', false)).toMatchObject({
      ok: false,
      error: { kind: 'unreachable' },
    });
    expect(rig.tx.unit(1).holdingRegisters.get(100)).toBe(1);
  });

  it.each<[string, unknown]>([
    ['an `Error`', new Error('no answer')],
    ['a non-`Error`', 'no answer'],
  ])('[15 §9] a handshake that rejects with %s is retried and is not fatal', async (_, thrown) => {
    const rig = await start(definition('box', { handshake: 'acme.broken' }), definition('other'));
    let fails = true;
    let attempts = 0;
    rig.ctx.plugins.add('modbus-handshake', 'acme.broken', {
      name: 'acme.broken',
      run: () => {
        attempts += 1;
        // Rejects the attempt with `thrown` as it is: a plugin may throw anything.
        if (fails) AbortSignal.abort(thrown).throwIfAborted();
        return Promise.resolve({ ok: true });
      },
    });

    await rig.run(two);
    await rig.advance(5000);
    await rig.advance(5000);

    expect(attempts).toBe(3);
    expect(await rig.get('1.acme.flag.01')).toEqual(UNREACHABLE);
    expect(await rig.get('2.acme.flag.01')).toBe(true);

    fails = false;
    await rig.advance(5000);
    await rig.advance(1000);

    expect(attempts).toBe(4);
    expect(await rig.get('1.acme.flag.01')).toBe(true);
  });

  it('[12 §10] a handshake that fails without a `detail` is retried', async () => {
    const rig = await start(definition('box', { handshake: 'acme.terse' }));
    let attempts = 0;
    rig.ctx.plugins.add('modbus-handshake', 'acme.terse', {
      name: 'acme.terse',
      run: () => {
        attempts += 1;
        return Promise.resolve({ ok: false, reason: 'timeout' });
      },
    });

    await rig.run(line([[1, 'box']]));
    await rig.advance(5000);

    expect(attempts).toBe(2);
    expect(await rig.get('1.acme.flag.01')).toEqual(UNREACHABLE);
  });

  it('[15 §10] a handshake that answers after `stop()` starts no scan', async () => {
    const rig = await start(definition('box', { handshake: 'acme.slow' }));
    let answer: (() => void) | undefined;
    rig.ctx.plugins.add('modbus-handshake', 'acme.slow', {
      name: 'acme.slow',
      run: () =>
        new Promise((resolve) => {
          answer = () => {
            resolve({ ok: true });
          };
        }),
    });
    await rig.run(line([[1, 'box']]));
    expect(answer).toBeDefined();

    await rig.stop();
    answer?.();
    await rig.advance(20_000);

    expect(rig.tx.calls).toEqual([]);
  });

  it('[15 §5] the driver writes nothing to a unit on its own, so the watchdog stays off', async () => {
    const rig = await start(
      definition('box', {
        features: [
          { kind: 'acme.flag', count: 1, value: bit(100) },
          { kind: 'unipi.sectionWatchdog', count: 1, enabled: bit(100, 1) },
        ],
      }),
    );

    await rig.run(line([[1, 'box']]));
    await rig.advance(20_000);

    expect(rig.tx.calls.length).toBeGreaterThan(0);
    expect(rig.tx.calls.filter(({ method }) => !method.startsWith('read'))).toEqual([]);
  });

  it('[15 §10] `stop()` ends retries and scans and closes the transport', async () => {
    const rig = await start(definition('box'), definition('other'));
    mismatched(rig);
    await rig.run(two);
    await rig.advance(1000);

    await rig.stop();
    const calls = rig.tx.calls.length;
    const attempts = rig.attempts.length;
    expect(attempts).toBeGreaterThan(0);
    await rig.advance(20_000);

    expect(rig.tx.calls).toHaveLength(calls);
    expect(rig.attempts).toHaveLength(attempts);
    expect(rig.closed()).toBe(1);
  });
});
