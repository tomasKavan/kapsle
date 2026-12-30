import { l10nPlugin } from '@kapsle/api-ws';
import type { Value } from '@kapsle/client';
import { fixtureTypes, type FixtureDevice } from '@kapsle/driver-kit/testing';
import { createKit, tail, type GroupId } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { wsExtensionKind, type WsExtensionDescriptor } from '@kapsle/ws-kit';
import { expect } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { startWsApi } from '../harness/ws-api.js';
import { runtimeDir, startDriver } from '../harness/ws-driver.js';
import { frames } from '../harness/ws-frames.js';
import { client, freePort, type Client } from '../harness/ws.js';
import { ask } from '../harness/ws-upload.js';

const config = makeConfig({
  id: 'api-ws-l10n',
  title: 'the `l10n` extension of the api `ws`',
  description: 'api-ws, ws-kit and a fixture driver with texts in two languages (32)',
});

const { Values } = createKit('device');
const KITCHEN = { en: 'Kitchen', cs: 'Kuchyně' };
const HALL = { en: 'Hall', cs: 'Chodba' };
const LIGHTS = { en: 'Lights', cs: 'Světla' };
const isGroupId = (id: string): id is GroupId => id !== '';

/** An `$introspect` answer with the group of the fixture labelled `label`. */
const grouped = (label: Value) => ({ ok: true, body: { groups: { lights: { label } } } });

/** An extension that records the `$introspect` payloads it is given. */
function spy(seen: Value[]): WsExtensionDescriptor<object> {
  return {
    meta: { label: { en: 'Spy' } },
    config: Values.struct({}),
    create: () => ({
      afterIntrospect: (ctx) => {
        seen.push(ctx.payload);
      },
    }),
  };
}

interface Api {
  readonly title: FixtureDevice<(typeof fixtureTypes.text)['fields']>;
  /** What the extension listed before `l10n` was given, oldest first. */
  readonly seen: readonly Value[];
  /** A session past both hellos, once the api has read the driver. */
  open(
    lang?: Value,
    headers?: Record<string, string>,
  ): Promise<Client & { readonly hello: unknown; readonly lang: unknown }>;
}

/** The api `ws` over `d1`, with `spy` and then, unless `without`, `l10n`. */
async function startApi(ctx: E2eContext, without = false): Promise<Api> {
  const seen: Value[] = [];
  const l10n = without
    ? undefined
    : await l10nPlugin(createKit('ws-extension', { definition: wsExtensionKind }));
  const plugins = new FakePluginRegistry().add('ws-extension', 'spy', spy(seen));
  if (l10n !== undefined) plugins.add('ws-extension', 'l10n', l10n);
  const dir = await runtimeDir(ctx);
  let title: Api['title'] | undefined;
  await startDriver(dir, undefined, (driver) => {
    const lights = 'lights';
    if (!isGroupId(lights)) throw new Error('no group');
    driver.kit.defineGroup(lights, { label: LIGHTS });
    title = driver.bind(tail('title'), fixtureTypes.text, { '@': KITCHEN }, { group: lights });
  });
  if (title === undefined) throw new Error('no title');
  const port = await freePort();
  await startWsApi({
    runtimeDir: dir,
    plugins,
    config: {
      listen: { host: '127.0.0.1', port },
      extensions: [{ use: 'spy' }, ...(without ? [] : [{ use: 'l10n' }])],
    },
  });
  const open: Api['open'] = async (lang, headers = {}) => {
    const session = client(`ws://127.0.0.1:${String(port)}/ws`, { headers });
    await session.opened;
    session.send({ type: 'hello', v: 1, ...(lang === undefined ? {} : { lang }) });
    // `lang` comes before the server hello (32 §3)
    const first = await session.messages.next();
    const hello = without ? first : await session.messages.next();
    expect(hello).toMatchObject({ type: 'hello' });
    const out = frames(session);
    await expect.poll(async () => (await out.ask('GET', 'd1:r1')).at(-1)?.ok).toBe(true);
    return { ...session, hello, lang: without ? undefined : first };
  };
  return { title, seen, open };
}

e2e(config, (test) => {
  test('[32 §7] after `setLang` a full `GET $introspect` is in the new language', async ({
    ctx,
  }) => {
    const api = await startApi(ctx);
    const session = await api.open('en');
    await expect(ask(session, 'd1:$introspect', undefined, 'GET')).resolves.toMatchObject(
      grouped('Lights'),
    );

    session.send({ type: 'setLang', lang: ['cs'] });

    await expect(session.messages.next()).resolves.toEqual({ type: 'lang', lang: ['cs'] });
    await expect(ask(session, 'd1:$introspect', undefined, 'GET')).resolves.toMatchObject(
      grouped('Světla'),
    );
  });

  test('[32 §7] two sessions with one language list share one cache entry', async ({ ctx }) => {
    const api = await startApi(ctx);
    const first = await api.open(['cs']);
    const second = await api.open(['cs']);
    await ask(first, 'd1:$introspect', undefined, 'GET');
    await ask(second, 'd1:$introspect', undefined, 'GET');

    expect(api.seen).toHaveLength(2);
    expect(api.seen[1]).toBe(api.seen[0]);
  });

  test('[32 §5] l10n runs before an extension listed earlier', async ({ ctx }) => {
    const api = await startApi(ctx);
    const session = await api.open(['cs']);

    await ask(session, 'd1:$introspect', undefined, 'GET');

    expect(api.seen).toMatchObject([{ groups: { lights: { label: 'Světla' } } }]);
  });

  test('[32 §2] `Accept-Language` of the upgrade gives the language', async ({ ctx }) => {
    const api = await startApi(ctx);

    const session = await api.open(undefined, { 'Accept-Language': 'cs' });

    expect(session.lang).toEqual({ type: 'lang', lang: ['cs'] });
    await expect(ask(session, 'd1:title', undefined, 'GET')).resolves.toMatchObject({
      body: 'Kuchyně',
    });
  });

  test('[32 §2] `hello.lang` goes before the `Accept-Language` of the upgrade', async ({ ctx }) => {
    const api = await startApi(ctx);

    const session = await api.open('en', { 'Accept-Language': 'cs' });

    expect(session.lang).toEqual({ type: 'lang', lang: ['en'] });
    await expect(ask(session, 'd1:title', undefined, 'GET')).resolves.toMatchObject({
      body: 'Kitchen',
    });
  });

  test('[32 §4] values and events of a `text` endpoint arrive resolved', async ({ ctx }) => {
    const api = await startApi(ctx);
    const session = await api.open(['cs']);
    await expect(ask(session, 'd1:title', undefined, 'GET')).resolves.toMatchObject({
      body: 'Kuchyně',
    });
    const out = frames(session);
    await out.subscribe('d1:title');
    await expect(out.next()).resolves.toMatchObject({ address: 'd1:title', value: 'Kuchyně' });

    api.title.set('@', HALL);

    await expect(out.next()).resolves.toMatchObject({ address: 'd1:title', value: 'Chodba' });
  });

  test('[32 §6] without l10n the api relays every language', async ({ ctx }) => {
    const api = await startApi(ctx, true);
    const session = await api.open(['cs']);

    await expect(ask(session, 'd1:title', undefined, 'GET')).resolves.toMatchObject({
      body: KITCHEN,
    });
    await expect(ask(session, 'd1:$introspect', undefined, 'GET')).resolves.toMatchObject(
      grouped(LIGHTS),
    );
  });
});
