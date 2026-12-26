import {
  driverId,
  reservedTails,
  tail,
  type DriverId,
  type DriverKitIntrospection,
  type Request,
} from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import {
  at,
  body,
  extensionRig,
  linkListener,
  listener,
  outcome,
} from './testing/extension-fixtures.js';
import { handMade, house, vault, type LinkSetup } from './testing/relay-fixtures.js';
import { events, internal, mark, send, subscribe } from './testing/subscription-fixtures.js';
import type { WsExtension } from './ws-extension.js';

const D1 = driverId('d1');
const level = at('d1', 'r1.level');

/** The one event of a subscription to an address clients do not reach. */
const unknown = (address: string): unknown => {
  const error: unknown = expect.objectContaining({ kind: 'unknown-address' });
  return { address, error };
};

/** An answer of a driver that could not read. */
const unreachableAnswer = (req: Request) =>
  Promise.resolve({
    v: 1 as const,
    id: req.id,
    re: req.id,
    ok: false as const,
    error: { kind: 'unreachable' as const, detail: 'not now' },
  });

/** An api with `drivers: [d1]` and one extension `a`, once the introspection has come. */
async function view(d1: LinkSetup = house()) {
  const r = extensionRig({ d1 }, [{ id: 'a' }]);
  const ctx = r.context('a');
  await r.settle();
  return { r, ctx };
}

/** {@link view} of a house whose devices the test reaches. */
async function viewHouse() {
  const d1 = house();
  return { ...(await view(d1)), d1 };
}

/** Relayed `d1` and `d2`, and every sort of link that clients do not reach. */
async function everything() {
  const d1 = house();
  const d2 = house();
  const r = extensionRig(
    { d1, d2, auth: house(), handmade: handMade },
    [{ id: 'a', declared: ['auth'] }],
    { privateLinks: ['auth'] },
  );
  const ctx = r.context('a');
  await r.settle();
  return { r, d1, d2, ctx };
}

/** What clients do not reach, as addresses of `everything()`; the first is a forbidden field. */
const unreachable = [
  at('d1', 'r1.pin'),
  at('kv', 'get'),
  at('auth', 'r1'),
  at('handmade', 'r1'),
  at('nope', 'r1'),
  at('d1', reservedTails.subscriptions),
];

/** The tails of one driver's devices, sorted. */
const tails = (introspection: DriverKitIntrospection | undefined): string[] =>
  (introspection?.devices ?? []).map((device): string => device.tail).sort();

/** The fields of {@link vault} in one driver's introspection. */
const vaultFields = (introspection: DriverKitIntrospection | undefined): string[] =>
  Object.keys(introspection?.kinds['test.vault']?.fields ?? {}).sort();

/** Records each `onIntrospection`. */
function introspections() {
  const got: (readonly [DriverId, DriverKitIntrospection | undefined])[] = [];
  const on = (driver: DriverId, introspection: DriverKitIntrospection | undefined): void => {
    got.push([driver, introspection]);
  };
  return { got, on };
}

const newVault = { '@': { on: false }, level: 1, pin: '1' };

describe("the api's view: requests", () => {
  it('[33 §7] get, set, call reach a relayed driver; a failure is a Response, nothing rejects', async () => {
    const { r, d1, ctx } = await viewHouse();
    d1.devices.front.callResult('@', { ok: true, result: 'opened' });

    expect(body(await ctx.get(level))).toBe(7);
    expect(outcome(await ctx.set(at('d1', 'r1'), { on: true }))).toBe('ok');
    const call = ctx.call(at('d1', 'front'), { by: { realm: 'idp', id: 'u-1' }, note: 'n' });
    expect(body(await call)).toBe('opened');
    expect(d1.devices.r1.sets).toEqual([{ field: '@', value: { on: true } }]);

    // a reading takes no SET
    expect(outcome(await ctx.set(level, 1))).not.toBe('ok');
    r.messaging.linkDown(D1);
    await r.settle();
    expect(outcome(await ctx.get(level))).toBe('link-down');
    expect(outcome(await ctx.set(at('d1', 'r1'), { on: false }))).toBe('link-down');
  });

  it('[33 §13] a request runs no hook and has no origin.client, also set and call', async () => {
    const hooked: string[] = [];
    const extension: WsExtension = {
      beforeRequest: (ctx) => {
        hooked.push(`before ${ctx.msg.method}`);
      },
      afterRequest: (ctx) => {
        hooked.push(`after ${ctx.msg.method}`);
      },
    };
    const d1 = house();
    const r = extensionRig({ d1 }, [{ id: 'a', create: () => extension }]);
    const ctx = r.context('a');
    await r.settle();
    d1.devices.front.callResult('@', { ok: true, result: 'opened' });
    const before = r.links.d1.requests.length;

    await ctx.get(level);
    await ctx.set(at('d1', 'r1'), { on: true });
    await ctx.call(at('d1', 'front'), { by: { realm: 'idp', id: 'u-1' }, note: 'n' });

    const sent = r.links.d1.requests.slice(before);
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'SET', 'CALL']);
    for (const { origin } of sent) {
      expect(origin).toMatchObject({ instanceId: 'ws' });
      expect(origin).not.toHaveProperty('client');
    }
    expect(hooked).toEqual([]);
  });

  it('[33 §7] an `actor` member the extension writes reaches the driver', async () => {
    const { d1, ctx } = await viewHouse();
    d1.devices.front.callResult('@', { ok: true, result: 'opened' });
    const payload = { by: { realm: 'idp', id: 'u-42' }, note: 'n' };

    expect(outcome(await ctx.call(at('d1', 'front'), payload))).toBe('ok');

    expect(d1.devices.front.calls).toEqual([{ field: '@', payload }]);
  });

  it('[33 §13] a forbidden field → unknown-address (get, set, call)', async () => {
    const { r, d1, ctx } = await viewHouse();
    const before = r.links.d1.requests.length;

    expect(outcome(await ctx.get(at('d1', 'r1.pin')))).toBe('unknown-address');
    expect(outcome(await ctx.set(at('d1', 'r1.pin'), '0'))).toBe('unknown-address');
    expect(outcome(await ctx.call(at('d1', 'r1.wipe'), 'all'))).toBe('unknown-address');

    expect(r.links.d1.requests).toHaveLength(before);
    expect(d1.devices.r1.sets).toEqual([]);
    expect(d1.devices.r1.calls).toEqual([]);
  });

  it('[33 §7] kv, a private link, a driver outside driver-kit, an unlisted reserved tail → unknown-address', async () => {
    const { r, ctx } = await everything();
    const addresses = [...unreachable.slice(1), at('d1', reservedTails.refs)];
    const reached = (): number => r.links.auth.requests.length + r.links.d1.requests.length;
    const before = reached();

    for (const address of addresses) {
      expect(outcome(await ctx.get(address)), address).toBe('unknown-address');
      expect(outcome(await ctx.set(address, 1)), address).toBe('unknown-address');
    }
    expect(reached()).toBe(before);
    expect(r.kv.calls).toEqual([]);
  });

  it("[33 §7] a CALL before the driver's introspection → not-ready", async () => {
    const { r, ctx } = await view({ ...house(), silentIntrospection: true });

    expect(outcome(await ctx.call(at('d1', 'front'), { note: 'n' }))).toBe('not-ready');
    expect(r.links.d1.reached('front')).toEqual([]);
  });
});

describe("the api's view: introspection and links", () => {
  it('[33 §13] introspection(): each relayed driver, full form, no forbidden field, kv, private link or non-driver-kit', async () => {
    const { ctx } = await everything();

    const all = ctx.introspection();

    expect([...all.keys()].sort()).toEqual(['d1', 'd2']);
    for (const introspection of all.values()) {
      expect(introspection).toMatchObject({ type: 'driver-kit', form: 'full' });
      expect(tails(introspection)).toEqual(['front', 'r1']);
      expect(vaultFields(introspection)).toEqual(['@', 'level']);
    }
  });

  it('[33 §7] introspection(): changes merged in; kept while the driver is down', async () => {
    const { r, ctx } = await view();

    r.links.d1.driver.bind(tail('r9'), vault, newVault);
    await r.settle();

    const merged = ctx.introspection().get(D1);
    expect(merged).toMatchObject({ form: 'full' });
    expect(tails(merged)).toEqual(['front', 'r1', 'r9']);
    expect(vaultFields(merged)).toEqual(['@', 'level']);

    r.messaging.linkDown(D1);
    await r.settle();
    expect(tails(ctx.introspection().get(D1))).toEqual(['front', 'r1', 'r9']);
  });

  it('[33 §7] introspection runs no introspect hook', async () => {
    const ran: string[] = [];
    const extension: WsExtension = {
      beforeIntrospect: () => {
        ran.push('before');
      },
      afterIntrospect: (ctx) => {
        ran.push('after');
        ctx.payload = {};
      },
    };
    const r = extensionRig({ d1: house() }, [{ id: 'a', create: () => extension }]);
    const ctx = r.context('a');
    const { got, on } = introspections();
    ctx.onIntrospection(on);
    await r.settle();
    r.links.d1.driver.bind(tail('r9'), vault, newVault);
    await r.settle();

    expect(tails(ctx.introspection().get(D1))).toEqual(['front', 'r1', 'r9']);
    expect(tails(got.at(-1)?.[1])).toEqual(['front', 'r1', 'r9']);
    expect(ran).toEqual([]);
  });

  it('[33 §13] onIntrospection fires on a new and a changed one, with undefined when not relayed any more', async () => {
    const r = extensionRig({ d1: { ...house(), down: true } }, [{ id: 'a' }]);
    const ctx = r.context('a');
    const { got, on } = introspections();
    ctx.onIntrospection(on);
    await r.settle();
    expect(got).toEqual([]);

    r.messaging.linkUp(D1);
    await r.settle();
    expect(got.map(([driver]) => driver)).toEqual(['d1']);
    expect(tails(got[0]?.[1])).toEqual(['front', 'r1']);

    got.length = 0;
    r.links.d1.driver.bind(tail('r9'), vault, newVault);
    await r.settle();
    expect(got.map(([driver]) => driver)).toEqual(['d1']);
    expect(tails(got[0]?.[1])).toEqual(['front', 'r1', 'r9']);

    got.length = 0;
    r.messaging.privateLinks(D1);
    await r.settle();
    expect(got).toEqual([['d1', undefined]]);
    expect(ctx.introspection().has(D1)).toBe(false);
  });

  it('[33 §7] onLink reports the drivers in $links, down and up', async () => {
    const { r, ctx } = await everything();
    const { got, on } = linkListener();
    ctx.onLink(on);
    got.length = 0;
    const ids = ['d1', 'auth', 'kv', 'handmade', 'd2'].map((id) => driverId(id));

    for (const id of ids) r.messaging.linkDown(id);
    await r.settle();
    for (const id of ids) r.messaging.linkUp(id);
    await r.settle();

    expect(got).toEqual([
      ['d1', false],
      ['d2', false],
      ['d1', true],
      ['d2', true],
    ]);
  });
});

describe("the api's view: subscriptions", () => {
  it("[33 §7] subscribe: the current value without seq, then the driver's events with seq", async () => {
    const { r, d1, ctx } = await viewHouse();
    // held by a session, so only the api's own read can bring the current value
    const client = await r.open();
    await subscribe(r, client, level);
    const { got, on } = listener();

    const subscription = ctx.subscribe(level, on);
    await r.settle();
    expect(subscription.address).toBe(level);
    expect(got).toEqual([{ address: level, value: 7 }]);

    d1.devices.r1.set('level', 8);
    await r.settle();
    expect(got.slice(1)).toMatchObject([{ address: level, value: 8 }]);
    expect(got[1]?.seq).toBeTypeOf('number');
  });

  it('[33 §7] subscribe: a failed read comes as `error`', async () => {
    const { r, ctx } = await view({
      ...house(),
      answer: (req, path) => (path === 'r1.level' ? unreachableAnswer(req) : undefined),
    });
    const { got, on } = listener();

    ctx.subscribe(level, on);
    await r.settle();

    expect(got).toMatchObject([{ address: level, error: { kind: 'unreachable' } }]);
    expect(got[0]).not.toHaveProperty('value');
  });

  it('[33 §7] subscribe: a fresh value when the driver is back', async () => {
    let failing = false;
    const home = house();
    const { r, ctx } = await view({
      ...home,
      answer: (req) => {
        if (!failing) return undefined;
        failing = false;
        return unreachableAnswer(req);
      },
    });
    const { got, on } = listener();
    ctx.subscribe(level, on);
    await r.settle();

    r.messaging.linkDown(D1);
    await r.settle();
    home.devices.r1.set('level', 8);
    await r.settle();
    got.length = 0;
    // the replay of the want-list goes first and fails, so what arrives is the api's own read
    failing = true;
    r.messaging.linkUp(D1);
    await r.settle();

    expect(got).toEqual([{ address: level, value: 8 }]);
  });

  it('[33 §7] two subscriptions on one address both get events; unsubscribe one, the other stays', async () => {
    const { r, d1, ctx } = await viewHouse();
    const first = listener();
    const second = listener();
    const one = ctx.subscribe(level, first.on);
    await r.settle();
    ctx.subscribe(level, second.on);
    await r.settle();
    expect(first.got.at(-1)).toMatchObject({ value: 7 });
    expect(second.got.at(-1)).toMatchObject({ value: 7 });

    d1.devices.r1.set('level', 8);
    await r.settle();
    expect(first.got.at(-1)).toMatchObject({ value: 8 });
    expect(second.got.at(-1)).toMatchObject({ value: 8 });

    ctx.unsubscribe(one);
    const seen = first.got.length;
    d1.devices.r1.set('level', 9);
    await r.settle();
    expect(first.got).toHaveLength(seen);
    expect(second.got.at(-1)).toMatchObject({ value: 9 });
  });

  it.each([true, false])(
    '[33 §13] an extension and a session on one address → one internal subscription, each gets the current value (extension first: %s)',
    async (extensionFirst) => {
      const { r, d1, ctx } = await viewHouse();
      const client = await r.open();
      const { got, on } = listener();
      const byExtension = async (): Promise<void> => {
        ctx.subscribe(level, on);
        await r.settle();
      };

      if (extensionFirst) await byExtension();
      await subscribe(r, client, level);
      if (!extensionFirst) await byExtension();

      expect(internal(r.messaging)).toEqual([level]);
      expect(got.at(-1)).toMatchObject({ value: 7 });
      expect(events(client).at(-1)).toMatchObject({ address: level, value: 7 });

      const from = mark(client);
      d1.devices.r1.set('level', 8);
      await r.settle();
      expect(got.at(-1)).toMatchObject({ value: 8 });
      expect(events(client, from)).toMatchObject([{ address: level, value: 8 }]);
    },
  );

  it.each([true, false])(
    '[33 §7] the internal subscription goes only when the last session and extension have left (extension leaves first: %s)',
    async (extensionLeavesFirst) => {
      const { r, d1, ctx } = await viewHouse();
      const client = await r.open();
      const { got, on } = listener();
      const subscription = ctx.subscribe(level, on);
      await subscribe(r, client, level);
      const extensionLeaves = async (): Promise<void> => {
        ctx.unsubscribe(subscription);
        await r.settle();
      };
      const sessionLeaves = async (): Promise<void> => {
        await send(r, client, 'UNSUBSCRIBE', level);
      };

      await (extensionLeavesFirst ? extensionLeaves : sessionLeaves)();
      expect(internal(r.messaging)).toEqual([level]);
      got.length = 0;
      const from = mark(client);
      d1.devices.r1.set('level', 8);
      await r.settle();
      expect(got).toHaveLength(extensionLeavesFirst ? 0 : 1);
      expect(events(client, from)).toHaveLength(extensionLeavesFirst ? 1 : 0);

      await (extensionLeavesFirst ? sessionLeaves : extensionLeaves)();
      expect(internal(r.messaging)).toEqual([]);
    },
  );

  it('[33 §7] subscribe to an address clients do not reach → { address, error } unknown-address once, then nothing', async () => {
    const { r, d1, ctx } = await everything();
    const listeners = unreachable.map((address) => {
      const heard = listener();
      ctx.subscribe(address, heard.on);
      return { address, got: heard.got };
    });
    await r.settle();

    d1.devices.r1.set('pin', '9999');
    r.messaging.linkDown(D1);
    await r.settle();
    r.messaging.linkUp(D1);
    await r.settle();

    for (const { address, got } of listeners) {
      expect(got, address).toEqual([unknown(address)]);
    }
    expect(internal(r.messaging)).toEqual([]);
  });

  it('[33 §7] an address that stops being reachable later → the same, once', async () => {
    const { r, d2, ctx } = await everything();
    const unbound = listener();
    const hidden = listener();
    const other = at('d2', 'r1.level');
    ctx.subscribe(level, unbound.on);
    ctx.subscribe(other, hidden.on);
    await r.settle();
    expect(unbound.got.at(-1)).toMatchObject({ value: 7 });
    expect(hidden.got.at(-1)).toMatchObject({ value: 7 });
    unbound.got.length = 0;
    hidden.got.length = 0;

    r.links.d1.driver.unbind(tail('r1'));
    r.messaging.privateLinks(driverId('auth'), driverId('d2'));
    await r.settle();
    // reachable again: the subscriptions have ended all the same
    const rebound = r.links.d1.driver.bind(tail('r1'), vault, newVault);
    r.messaging.privateLinks(driverId('auth'));
    await r.settle();
    rebound.set('level', 9);
    d2.devices.r1.set('level', 9);
    await r.settle();

    expect(unbound.got).toEqual([unknown(level)]);
    expect(hidden.got).toEqual([unknown(other)]);
    expect(internal(r.messaging)).toEqual([]);
  });
});
