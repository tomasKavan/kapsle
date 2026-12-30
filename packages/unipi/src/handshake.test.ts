import { readFileSync } from 'node:fs';

import type { Census, Identifies, UnresolvedDefinition } from '@kapsle/hw-definitions';
import { handshakeKind, type HandshakeResult } from '@kapsle/modbus-kit';
import { FakeModbusTransport, type Memory } from '@kapsle/modbus-kit/testing';
import { createKit } from '@kapsle/module-sdk';
import { FakeClock, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { unipiHandshake } from './index.js';

const UNIT = 3;

/** The identification block of a board, holding 1000–1009. */
interface Board {
  readonly firmware?: number;
  /** 1001: DI in the low byte, DO and RO in the high byte. */
  readonly ios?: number;
  /** 1002: RS485 lines in bits 0–3, AO in bits 4–7, AI in bits 8–15. */
  readonly peripherals?: number;
  readonly hardwareId?: number;
}

/** 4 DI, 3 DO, 2 RO, 6 AI, 1 AO, and every bit of the RS485 lines set. */
const BOARD: Required<Board> = {
  firmware: 0x0600,
  ios: 0x0504,
  peripherals: 0x061f,
  hardwareId: 7,
};
const CENSUS = { di: 4, do: 3, ro: 2, ai: 6, ao: 1 } as const;

function memory(board: Board): Partial<Memory> {
  const { firmware, ios, peripherals, hardwareId } = { ...BOARD, ...board };
  const words = [firmware, ios, peripherals, 0, hardwareId, 0, 0, 0, 0, 0];
  return { holdingRegisters: Object.fromEntries(words.map((word, i) => [1000 + i, word])) };
}

function definition(identifies: Identifies, census?: Census): UnresolvedDefinition {
  return {
    id: 'unipi/modbus/unipi/box',
    transport: 'modbus',
    vendor: 'unipi',
    device: 'box',
    name: 'Box',
    handshake: 'unipi.handshake',
    identifies,
    ...(census === undefined ? {} : { census }),
    blocks: [],
    groups: [],
    features: [],
  };
}

const plugin = async () =>
  unipiHandshake(createKit('modbus-handshake', { definition: handshakeKind }));

function transport(board: Board = {}) {
  const tx = new FakeModbusTransport({ clock: new FakeClock() });
  const unit = tx.unit(UNIT, memory(board));
  return { tx, unit };
}

async function shake(def: UnresolvedDefinition, board: Board = {}): Promise<HandshakeResult> {
  const { tx } = transport(board);
  return (await plugin()).run(tx, UNIT, def);
}

const OK = { ok: true };
const refused = (reason: NonNullable<HandshakeResult['reason']>) => ({ ok: false, reason });

describe('unipi.handshake', () => {
  it('[12 §10] is the manifest’s `modbus-handshake` of its name and passes `handshakeKind`', async () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toHaveProperty(
      'kapsle.contributes',
      expect.arrayContaining([
        {
          kind: 'modbus-handshake',
          id: 'unipi.handshake',
          path: './dist/handshake.js',
          export: 'unipiHandshake',
        },
      ]),
    );
    const handshake = await plugin();
    const plugins = new FakePluginRegistry().add('modbus-handshake', 'unipi.handshake', handshake);

    const resolved = await plugins.resolve('modbus-handshake', 'unipi.handshake');

    expect(handshake.name).toBe('unipi.handshake');
    expect(handshakeKind.guard(resolved, 'unipi.handshake')).toBe(handshake);
  });

  it('[12 §10] a matching unit is `ok`, from reads of holding 1000–1009 of that unit only', async () => {
    const { tx } = transport();

    const result = await (await plugin()).run(tx, UNIT, definition({ hardwareId: 7 }, CENSUS));

    expect(result).toMatchObject(OK);
    expect(tx.calls.length).toBeGreaterThan(0);
    for (const call of tx.calls) {
      expect(call).toMatchObject({ method: 'readHoldingRegisters', unitId: UNIT });
      if (call.method !== 'readHoldingRegisters') continue;
      expect(call.address).toBeGreaterThanOrEqual(1000);
      expect(call.address + call.count).toBeLessThanOrEqual(1010);
    }
  });

  it('[12 §14] firmware below `minFirmware` is `firmware-below-floor`', async () => {
    const def = definition({ hardwareId: 7, minFirmware: 0x0600 });

    expect(await shake(def, { firmware: 0x05ff })).toMatchObject(refused('firmware-below-floor'));
  });

  it.each([0x0600, 0x0601])('[12 §14] firmware %i at or above the floor passes', async (fw) => {
    const def = definition({ hardwareId: 7, minFirmware: 0x0600 });

    expect(await shake(def, { firmware: fw })).toMatchObject(OK);
  });

  it('[12 §14] without `minFirmware` any firmware passes', async () => {
    expect(await shake(definition({ hardwareId: 7 }), { firmware: 0 })).toMatchObject(OK);
  });

  it.each([
    ['hardwareId', definition({ hardwareId: 8, minFirmware: 0x0600 })],
    ['census', definition({ minFirmware: 0x0600 }, { ...CENSUS, di: 5 })],
  ])('[12 §10] firmware is checked before a wrong %s', async (_what, def) => {
    expect(await shake(def, { firmware: 0x0500 })).toMatchObject(refused('firmware-below-floor'));
  });

  it('[12 §14] a `hardwareId` that differs from 1004 is `hardware-id-mismatch`', async () => {
    expect(await shake(definition({ hardwareId: 8 }, CENSUS))).toMatchObject(
      refused('hardware-id-mismatch'),
    );
  });

  it('[12 §14] a `hardwareId` equal to 1004 is `ok`', async () => {
    expect(await shake(definition({ hardwareId: 7 }))).toMatchObject(OK);
  });

  it('[12 §10] with `hardwareId` the census is not compared', async () => {
    const wrong = { di: 9, do: 9, ro: 9, ai: 9, ao: 9 };

    expect(await shake(definition({ hardwareId: 7 }, wrong))).toMatchObject(OK);
  });

  it.each(['di', 'do', 'ro', 'ai', 'ao'] as const)(
    '[12 §14] a census that differs in `%s` is `census-mismatch`',
    async (key) => {
      const census = { ...CENSUS, [key]: CENSUS[key] + 1 };

      expect(await shake(definition({}, census))).toMatchObject(refused('census-mismatch'));
    },
  );

  it('[12 §10] census: DI from the low byte of 1001, DO + RO from the high, AO and AI from 1002', async () => {
    expect(await shake(definition({}, CENSUS))).toMatchObject(OK);
  });

  it.each([
    ['ro', { di: 4, ro: 5, ai: 6, ao: 1 }],
    ['do', { di: 4, do: 5, ai: 6, ao: 1 }],
  ])('[12 §10] census with only `%s` given counts the other as 0', async (_key, census) => {
    expect(await shake(definition({}, census))).toMatchObject(OK);
  });

  it('[12 §10] a read that times out is `timeout`', async () => {
    const { tx, unit } = transport();
    unit.gone();

    const result = await (await plugin()).run(tx, UNIT, definition({}, CENSUS));

    expect(result).toMatchObject(refused('timeout'));
  });

  it('[12 §10] an unreachable unit is `unreachable`', async () => {
    const { tx, unit } = transport();
    unit.fail('unreachable', { times: 10 });

    const result = await (await plugin()).run(tx, UNIT, definition({}, CENSUS));

    expect(result).toMatchObject(refused('unreachable'));
  });

  it('[12 §10] a read answered with a Modbus exception is not `ok`', async () => {
    const { tx, unit } = transport();
    unit.fail('illegal-data-address', { times: 10 });

    const result = await (await plugin()).run(tx, UNIT, definition({}, CENSUS));

    expect(result.ok).toBe(false);
  });
});
