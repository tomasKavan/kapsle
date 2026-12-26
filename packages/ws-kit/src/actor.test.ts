import type { Value, WireRequest } from '@kapsle/client';
import { driverId } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import type { RequestCtx } from './request-ctx.js';
import { house, relayRig } from './testing/relay-fixtures.js';
import type { WsExtension } from './ws-extension.js';

const by = { realm: 'idp', id: 'u-1' };
const hooked = { realm: 'idp', id: 'u-42' };

const unknownAddress = { ok: false, error: { kind: 'unknown-address' } };

/** A `CALL` of the door. */
const unlock = (payload: Value) => ({ address: 'd1:front', method: 'CALL', payload }) as const;

describe('actor', () => {
  it("[33 §13] a client's actor member never reaches the driver, with no extension", async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();

    await r.ask(client, unlock({ by, note: 'x' }));

    expect(home.devices.front.calls).toEqual([{ field: '@', payload: { note: 'x' } }]);
  });

  it('[33 §5] an actor member nested in the arguments never reaches the driver', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();

    await r.ask(
      client,
      unlock({
        note: 'x',
        inner: { by, note: 'inner' },
        list: [
          { by, note: 'first' },
          { by, note: 'second' },
        ],
        map: { key: { by, note: 'mapped' } },
        choice: { t: 'signed', by, note: 'chosen' },
      }),
    );

    expect(home.devices.front.calls.map((call) => call.payload)).toEqual([
      {
        note: 'x',
        inner: { note: 'inner' },
        list: [{ note: 'first' }, { note: 'second' }],
        map: { key: { note: 'mapped' } },
        choice: { t: 'signed', note: 'chosen' },
      },
    ]);
  });

  it('[33 §13] a hook finds it in ctx.sent, and what the hook writes reaches the driver', async () => {
    const seen: { sent: WireRequest; msg: WireRequest }[] = [];
    const extension: WsExtension = {
      beforeRequest: (ctx: RequestCtx) => {
        seen.push({ sent: ctx.sent, msg: ctx.msg });
        ctx.msg = { ...ctx.msg, payload: { note: 'x', by: hooked } };
      },
    };
    const home = house();
    const r = relayRig({ d1: home }, [extension]);
    const client = await r.open();

    await r.ask(client, unlock({ by, note: 'x' }));

    expect(seen.map(({ sent }) => sent.payload)).toEqual([{ by, note: 'x' }]);
    expect(seen.map(({ msg }) => msg.payload)).toEqual([{ note: 'x' }]);
    expect(home.devices.front.calls.map((call) => call.payload)).toEqual([
      { note: 'x', by: hooked },
    ]);
  });

  it("[33 §13] a CALL before the driver's introspection is not-ready", async () => {
    const r = relayRig({ d1: { ...house(), silentIntrospection: true } });
    const client = await r.open();

    await expect(r.ask(client, unlock({ by, note: 'x' }))).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not-ready' },
    });

    expect(r.links.d1.reached('front')).toEqual([]);
  });

  it('[33 §5] a CALL of a field not in the introspection is unknown-address', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();

    for (const at of ['nothing', 'front.nothing', 'r1.nothing']) {
      await expect(
        r.ask(client, { address: `d1:${at}`, method: 'CALL', payload: { by } }),
      ).resolves.toMatchObject(unknownAddress);
      expect(r.links.d1.reached(at)).toEqual([]);
    }
  });

  it('[33 §5] the checks run after the hooks, so a hook cannot redirect to what is not relayed', async () => {
    let target = '';
    const extension: WsExtension = {
      beforeRequest: (ctx) => {
        ctx.msg = { ...ctx.msg, address: target };
      },
    };
    const r = relayRig({ d1: house(), kv: house(), auth: house() }, [extension]);
    r.messaging.privateLinks(driverId('auth'));
    const client = await r.open();

    for (const address of ['kv:r1', 'auth:r1', 'nope:r1', 'd1:r1.pin', 'd1:$subscriptions']) {
      target = address;
      await expect(r.ask(client, { address: 'd1:r1' })).resolves.toMatchObject(unknownAddress);
    }

    expect(r.links.kv.reached('r1')).toEqual([]);
    expect(r.links.auth.reached('r1')).toEqual([]);
    expect(r.links.d1.reached('r1.pin')).toEqual([]);
    expect(r.links.d1.reached('$subscriptions')).toEqual([]);
  });
});
