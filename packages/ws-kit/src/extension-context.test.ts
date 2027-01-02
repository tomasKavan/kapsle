import type { Value } from '@kapsle/client';
import { apiId, createKit, driverId, tail } from '@kapsle/module-sdk';
import { FakeLogger, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { createExtensionContexts } from './create-extension-contexts.js';
import { createSessionHost } from './create-session-host.js';
import type { ExtensionContext } from './extension-context.js';
import {
  at,
  body,
  extensionRig,
  linkListener,
  listener,
  logged,
  outcome,
  PUBLIC_URL,
} from './testing/extension-fixtures.js';
import { house, linkDrivers, vault } from './testing/relay-fixtures.js';
import { drive } from './testing/session-host-fixtures.js';
import { internal } from './testing/subscription-fixtures.js';
import type { WsExtension } from './ws-extension.js';

const D1 = driverId('d1');
const AUTH = driverId('auth');

/** `drivers: [d1]`, and `auth` that only the extension `a` declares. */
function privately() {
  const d1 = house();
  const auth = house();
  const r = extensionRig(
    { d1, auth },
    [
      { id: 'a', declared: ['auth'] },
      { id: 'b', declared: ['d1'] },
    ],
    { privateLinks: ['auth'] },
  );
  return { r, d1, auth, a: r.context('a') };
}

describe('create', () => {
  it("[33 §7] create runs once, with the api's id and publicUrl, plugins and log", async () => {
    const { Values } = createKit('device');
    const { clock, messaging } = linkDrivers({});
    const log = new FakeLogger();
    const plugins = new FakePluginRegistry();
    const contexts = createExtensionContexts({
      apiId: apiId('ws'),
      publicUrl: PUBLIC_URL,
      extensions: ['a'],
      messaging,
      plugins,
      clock,
      log,
    });
    const made: { readonly ctx: ExtensionContext; readonly config: unknown }[] = [];
    const hosted = contexts.create(
      'a',
      {
        meta: { label: { en: 'Fixture' } },
        config: Values.struct({ name: Values.string() }),
        create: (ctx, config) => {
          made.push({ ctx, config });
          return {};
        },
      },
      { name: 'given' },
    );
    const host = createSessionHost({
      apiId: apiId('ws'),
      kapsleVersion: '1.2.3',
      messaging,
      extensions: [hosted],
      contexts,
      clock,
      log,
    });
    const r = drive(host, clock, log);
    await r.open();
    await r.open();

    expect(hosted.id).toBe('a');
    expect(made).toHaveLength(1);
    expect(made[0]?.config).toEqual({ name: 'given' });
    const ctx = made[0]?.ctx;
    expect(ctx?.api).toEqual({ id: 'ws', publicUrl: PUBLIC_URL, extensions: ['a'] });
    expect(ctx?.plugins).toBe(plugins);
    ctx?.log.warn('from the extension');
    expect(logged(log, 'from the extension')).toBe(true);
  });

  it('[33 §13] api.extensions has every id of the list, in its order, already in `create`', () => {
    const seen: (readonly [string, readonly string[]])[] = [];
    const reads = (id: string) => ({
      id,
      create: ({ api }: ExtensionContext): WsExtension => {
        // a copy: what it has now, before the next ones are created
        seen.push([id, [...api.extensions]]);
        return {};
      },
    });

    extensionRig({}, [reads('c'), reads('a'), reads('b')]);

    const list = ['c', 'a', 'b'];
    expect(seen).toEqual([
      ['c', list],
      ['a', list],
      ['b', list],
    ]);
  });
});

describe('kv', () => {
  it("[33 §13] ctx.kv keys land under ext.<id>. in the api's kv namespace", async () => {
    const r = extensionRig({}, [{ id: 'a' }]);
    const { kv } = r.context('a');
    await r.settle();

    await kv.set('layout', { n: 1 });
    await kv.batch([
      { op: 'set', key: 'x.y', value: 2 },
      { op: 'set', key: 'z', value: 3 },
    ]);

    expect([...r.kv.data.keys()].sort()).toEqual(['ext.a.layout', 'ext.a.x.y', 'ext.a.z']);
    await expect(kv.get('layout')).resolves.toEqual({ n: 1 });
    await expect(kv.has('x.y')).resolves.toBe(true);
    await kv.delete('x.y');
    await kv.batch([{ op: 'delete', key: 'z' }]);
    await expect(kv.has('x.y')).resolves.toBe(false);
    expect([...r.kv.data.keys()]).toEqual(['ext.a.layout']);
  });

  it("[33 §7] two extensions do not see each other's keys (list, get)", async () => {
    const r = extensionRig({}, [{ id: 'a' }, { id: 'b' }]);
    const a = r.context('a').kv;
    const b = r.context('b').kv;
    await r.settle();

    await a.set('mine', 'of a');
    await b.set('mine', 'of b');
    await b.set('other', 1);

    await expect(a.list()).resolves.toEqual(['mine']);
    await expect(a.get('mine')).resolves.toBe('of a');
    await expect(a.get('other')).resolves.toBeUndefined();
    await expect(a.get('ext.b.mine')).resolves.toBeUndefined();
    await expect(a.has('other')).resolves.toBe(false);
    await expect(b.list()).resolves.toEqual(['mine', 'other']);
  });
});

describe('private links', () => {
  it("[33 §7] private() of an undeclared id throws, also another extension's declaredLink", async () => {
    const r = extensionRig(
      { d1: house(), auth: house(), secret: house() },
      [
        { id: 'a', declared: ['auth'] },
        { id: 'b', declared: ['secret'] },
      ],
      { privateLinks: ['auth', 'secret'] },
    );
    await r.settle();
    const a = r.context('a');

    expect(() => a.private(AUTH)).not.toThrow();
    for (const id of ['secret', 'd1', 'nope']) {
      expect(() => a.private(driverId(id)), id).toThrow();
    }
  });

  it('[33 §13] private() reaches a forbidden field; get, set, call on a link not in drivers:', async () => {
    const { r, auth, a } = privately();
    await r.settle();
    const link = a.private(AUTH);
    auth.devices.r1.callResult('wipe', { ok: true, result: 'wiped' });

    expect(body(await link.get(at('auth', 'r1.pin')))).toBe('1234');
    expect(outcome(await link.set(at('auth', 'r1.pin'), '9999'))).toBe('ok');
    expect(body(await link.call(at('auth', 'r1.wipe'), 'all'))).toBe('wiped');
    expect(auth.devices.r1.sets).toEqual([{ field: 'pin', value: '9999' }]);
    expect(auth.devices.r1.calls).toEqual([{ field: 'wipe', payload: 'all' }]);
  });

  it("[33 §7] private(): another driver's address → unknown-address", async () => {
    const { r, d1, a } = privately();
    await r.settle();
    const link = a.private(AUTH);
    const before = r.links.d1.requests.length;

    expect(outcome(await link.get(at('d1', 'r1.level')))).toBe('unknown-address');
    expect(outcome(await link.set(at('d1', 'r1'), { on: true }))).toBe('unknown-address');
    expect(outcome(await link.call(at('d1', 'r1.wipe'), 'all'))).toBe('unknown-address');
    expect(r.links.d1.requests).toHaveLength(before);
    expect(d1.devices.r1.sets).toEqual([]);
  });

  it("[33 §7] private().subscribe: current value, then the driver's events; unsubscribe stops them", async () => {
    const { r, auth, a } = privately();
    await r.settle();
    const link = a.private(AUTH);
    const { got, on } = listener();

    const subscription = link.subscribe(at('auth', 'r1.pin'), on);
    await r.settle();
    expect(subscription.address).toBe('auth:r1.pin');
    expect(got.at(-1)).toMatchObject({ address: 'auth:r1.pin', value: '1234' });

    got.length = 0;
    auth.devices.r1.set('pin', '9999');
    await r.settle();
    expect(got).toMatchObject([{ address: 'auth:r1.pin', value: '9999' }]);
    expect(got[0]?.seq).toBeTypeOf('number');

    got.length = 0;
    link.unsubscribe(subscription);
    auth.devices.r1.set('pin', '0000');
    await r.settle();
    expect(got).toEqual([]);
    expect(internal(r.messaging)).toEqual([]);
  });

  it('[33 §7] private().onLink reports that driver only', async () => {
    const { r, a } = privately();
    await r.settle();
    const { got, on } = linkListener();
    a.private(AUTH).onLink(on);
    got.length = 0;

    r.messaging.linkDown(D1);
    r.messaging.linkDown(AUTH);
    await r.settle();
    r.messaging.linkUp(D1);
    r.messaging.linkUp(AUTH);
    await r.settle();

    expect(got).toEqual([
      ['auth', false],
      ['auth', true],
    ]);
  });

  it('[33 §7] a private link is not relayed, not in $links; one in drivers: too is both', async () => {
    const { r, a } = privately();
    await r.settle();
    const client = await r.open();

    await expect(r.ask(client, { address: 'auth:r1' })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'unknown-address' },
    });
    await expect(r.ask(client, { address: '$links' })).resolves.toMatchObject({
      body: [{ driver: 'd1', up: true }],
    });
    // `b` declares `d1`, which `drivers:` holds too
    await expect(r.ask(client, { address: 'd1:r1' })).resolves.toMatchObject({ ok: true });
    await expect(r.ask(client, { address: 'd1:r1.pin' })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'unknown-address' },
    });
    expect(body(await r.context('b').private(D1).get(at('d1', 'r1.pin')))).toBe('1234');
    expect(body(await a.private(AUTH).get(at('auth', 'r1.pin')))).toBe('1234');
  });
});

describe('cleanup', () => {
  it('[33 §7] stop drops every subscription and callback, then calls stop()', async () => {
    const d1 = house();
    const auth = house();
    const called: (readonly Value[])[] = [];
    const heard: string[] = [];
    let subscriptions: () => readonly string[] = () => [];
    const extension: WsExtension = {
      stop: () => {
        called.push([...subscriptions()]);
        return Promise.resolve();
      },
    };
    const r = extensionRig(
      { d1, auth },
      [{ id: 'a', declared: ['auth'], create: () => extension }],
      { privateLinks: ['auth'] },
    );
    subscriptions = () => internal(r.messaging);
    const ctx = r.context('a');
    await r.settle();
    ctx.subscribe(at('d1', 'r1.level'), () => heard.push('view'));
    ctx.private(AUTH).subscribe(at('auth', 'r1.level'), () => heard.push('private'));
    ctx.onLink(() => heard.push('link'));
    ctx.private(AUTH).onLink(() => heard.push('private link'));
    ctx.onIntrospection(() => heard.push('introspection'));
    await r.settle();
    expect(internal(r.messaging)).toEqual(['auth:r1.level', 'd1:r1.level']);
    heard.length = 0;

    await r.host.stop();

    expect(called).toEqual([[]]);
    d1.devices.r1.set('level', 8);
    auth.devices.r1.set('level', 8);
    r.links.d1.driver.bind(tail('r9'), vault, { '@': { on: false }, level: 1, pin: '1' });
    r.messaging.linkDown(D1);
    r.messaging.linkDown(AUTH);
    await r.settle();
    r.messaging.linkUp(D1);
    r.messaging.linkUp(AUTH);
    await r.settle();
    expect(heard).toEqual([]);
  });

  it('[33 §7] a throwing or rejecting stop() is logged; the others still stop', async () => {
    const stopped: string[] = [];
    const stops = (id: string, stop: () => Promise<void>) => ({
      id,
      create: (): WsExtension => ({
        stop: () => {
          stopped.push(id);
          return stop();
        },
      }),
    });
    const r = extensionRig({}, [
      stops('a', () => {
        throw new Error('a threw');
      }),
      stops('b', () => Promise.reject(new Error('b rejected'))),
      stops('c', () => Promise.resolve()),
    ]);

    await expect(r.host.stop()).resolves.toBeUndefined();

    expect(stopped.sort()).toEqual(['a', 'b', 'c']);
    expect(logged(r.log, 'a threw')).toBe(true);
    expect(logged(r.log, 'b rejected')).toBe(true);
  });
});
