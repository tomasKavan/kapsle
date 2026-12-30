import { describe, expect, it, vi } from 'vitest';

import { boot, definition } from '../testing/hw-fixtures.js';
import { handshakeKind } from './handshake-kind.js';
import type { ModbusHandshake } from './modbus-handshake.js';

const named = (handshake: string) =>
  definition([], [], { handshake, identifies: { minFirmware: 0x0600, hardwareId: 7 } });

describe('handshake', () => {
  it('[12 §10] `none`: `ok`, no wire call, no firmware or identity check', async () => {
    const { hw, tx } = await boot();

    expect(await hw.handshake(1, named('none'))).toEqual({ ok: true });
    expect(tx.calls).toEqual([]);
  });

  it('[12 §10] a name that is no plugin is fatal before any wire call', async () => {
    const { hw, tx } = await boot();

    await expect(hw.handshake(1, named('acme.nothing'))).rejects.toThrow('acme.nothing');
    expect(tx.calls).toEqual([]);
  });

  it('[12 §10] a fixture plugin resolves and runs once, its result is returned', async () => {
    const { ctx, hw, tx } = await boot();
    const answer = { ok: false, reason: 'census-mismatch', detail: 'di' } as const;
    const run = vi.fn<ModbusHandshake['run']>(() => Promise.resolve(answer));
    const handshake: ModbusHandshake = { name: 'acme.shake', run };
    ctx.plugins.add('modbus-handshake', handshake.name, handshake);
    const def = named('acme.shake');

    expect(await hw.resolveHandshake('acme.shake')).toBe(handshake);
    expect(await hw.handshake(3, def)).toEqual(answer);
    expect(run).toHaveBeenCalledExactlyOnceWith(tx, 3, def);
  });

  it('[12 §10] the guard refuses a wrong name or a missing `run`', () => {
    const handshake = { name: 'acme.shake', run: () => Promise.resolve({ ok: true }) };

    expect(handshakeKind.guard(handshake, 'acme.shake')).toBe(handshake);
    for (const wrong of [null, 'x', {}, { name: 'acme.shake' }, { name: 'acme.shake', run: 1 }]) {
      expect(() => handshakeKind.guard(wrong, 'acme.shake')).toThrow('acme.shake');
    }
    expect(() => handshakeKind.guard(handshake, 'acme.other')).toThrow('acme.other');
    expect(handshakeKind.metaOf?.(handshake)).toEqual({ label: 'acme.shake' });
  });
});
