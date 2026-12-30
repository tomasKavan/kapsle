import { readFileSync } from 'node:fs';

import type { ResolvedFeature, ResolvedNode } from '@kapsle/hw-definitions';
import { binderKind, type WireBindCtx } from '@kapsle/modbus-kit';
import { FakeModbusTransport } from '@kapsle/modbus-kit/testing';
import {
  address,
  createKit,
  deadlineFrom,
  driverId,
  messageId,
  millis,
  tail,
  type Request,
} from '@kapsle/module-sdk';
import { FakeClock, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { unipiSectionWatchdog, unipiSectionWatchdogBinder } from './index.js';

const KIND = 'unipi.sectionWatchdog';
const UNIT = 5;
/** Not the addresses of any board, so a constant in the binder fails. */
const SAVE = 71;
const RESET = 42;
const ADDRESSES = { saveConfig: SAVE, reset: RESET } as const;

const coil = (addr: number): ResolvedNode => ({
  type: 'method',
  write: { space: 'coil', addr, encoding: 'bool', scale: 1, integer: false },
});

const FEATURE: ResolvedFeature = {
  kind: KIND,
  channels: [{ nn: 1, fields: { saveConfig: coil(SAVE), reset: coil(RESET) } }],
};

const plugin = async () =>
  unipiSectionWatchdogBinder(createKit('modbus-binder', { definition: binderKind }));

async function setup() {
  const clock = new FakeClock();
  const tx = new FakeModbusTransport({ clock });
  tx.unit(UNIT, { coils: { [SAVE]: false, [RESET]: false } });
  // Stands in for the kit's (12 §8), so that the test sees what goes in and what comes out.
  const outcomeOf = vi.fn<WireBindCtx['outcomeOf']>(() => ({
    ok: false,
    kind: 'timeout',
    detail: 'from outcomeOf',
  }));
  const ctx: WireBindCtx = {
    tx,
    unitId: UNIT,
    cache: {
      get: () => undefined,
      polledStatus: () => ({ readAt: new Date(0), stale: true }),
      patch: () => undefined,
    },
    outcomeOf,
  };
  const deviceType = await unipiSectionWatchdog(createKit('device'));
  const handlers = (await plugin()).bind(ctx, FEATURE, deviceType);
  const deadline = deadlineFrom(clock, millis(1234));
  const call = (field: 'saveConfig' | 'reset') => {
    const handler = handlers[field];
    if (handler?.onCall === undefined) throw new Error(`no onCall for ${field}`);
    const request: Request = {
      v: 1,
      id: messageId('call-1'),
      address: address(driverId('self'), tail(`5.${KIND}.01.${field}`)),
      method: 'CALL',
      deadline,
      origin: { instanceId: driverId('other'), instanceType: 'driver' },
    };
    return handler.onCall(undefined, request);
  };
  return { tx, outcomeOf, handlers, call, deadline };
}

const FIELDS = ['saveConfig', 'reset'] as const;

describe('unipi.sectionWatchdog binder', () => {
  it('[12 §8] is the manifest’s `modbus-binder` of its kind and passes `binderKind`', async () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toHaveProperty(
      'kapsle.contributes',
      expect.arrayContaining([
        {
          kind: 'modbus-binder',
          id: KIND,
          path: './dist/section-watchdog-binder.js',
          export: 'unipiSectionWatchdogBinder',
        },
      ]),
    );
    const binder = await plugin();
    const plugins = new FakePluginRegistry().add('modbus-binder', KIND, binder);

    const resolved = await plugins.resolve('modbus-binder', KIND);

    expect(binder.kind).toBe(KIND);
    expect(binderKind.guard(resolved, KIND)).toBe(binder);
  });

  it('[12 §8] `bind()` returns `saveConfig` and `reset` only, each with `onCall` only', async () => {
    const { handlers, tx } = await setup();

    expect(Object.keys(handlers).sort()).toEqual(['reset', 'saveConfig']);
    for (const field of FIELDS) expect(Object.keys(handlers[field] ?? {})).toEqual(['onCall']);
    expect(tx.calls).toEqual([]);
  });

  it.each(FIELDS)('[12 §8] a CALL of `%s` sets its coil from the feature', async (field) => {
    const { call, tx } = await setup();

    await call(field);

    expect(tx.calls).toMatchObject([
      { method: 'writeSingleCoil', unitId: UNIT, address: ADDRESSES[field], value: true },
    ]);
  });

  it.each(FIELDS)('[12 §8] `%s` answers what `outcomeOf` gives for the write', async (field) => {
    const { call, outcomeOf, tx } = await setup();
    tx.unit(UNIT).fail('slave-device-busy');

    const answer = await call(field);

    expect(outcomeOf).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ ok: false, kind: 'domain-error' }),
    );
    expect(answer).toEqual({ ok: false, kind: 'timeout', detail: 'from outcomeOf' });
  });

  it.each(FIELDS)('[12 §8] `%s` does not catch what `outcomeOf` throws', async (field) => {
    const { call, outcomeOf } = await setup();
    const refusal = new Error('RejectedPayload');
    outcomeOf.mockImplementation(() => {
      throw refusal;
    });

    await expect(call(field)).rejects.toBe(refusal);
  });

  it.each(FIELDS)(
    '[12 §8] the deadline of the request reaches the write of `%s`',
    async (field) => {
      const { call, tx, deadline } = await setup();
      const write = vi.spyOn(tx, 'writeSingleCoil');

      await call(field);

      expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ deadline }));
    },
  );
});
