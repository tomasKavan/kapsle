import { ClientError, type ClientState, type KapsleClient, type WireError } from '@kapsle/client';
import { FakeKapsleClient } from '@kapsle/client/testing';
import { resolveText } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { flush } from '../testing/spa-fixtures.js';
import { createHostBanners, type HostBanner } from './host-banner.js';

const USER = '$ext.inspector.user';
const NO_USER = new ClientError({ kind: 'inspector', code: 'no-user' });

/** A client before its first server hello, which `FakeKapsleClient` is never. */
class StartingClient implements Pick<KapsleClient, 'state' | 'onState' | 'get' | 'reconnect'> {
  state: ClientState = 'connecting';
  readonly asked: string[] = [];
  readonly #listeners = new Set<(state: ClientState) => void>();

  onState(fn: (state: ClientState) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  get(address: string): Promise<never> {
    this.asked.push(address);
    return Promise.reject(NO_USER);
  }

  reconnect(): void {
    throw new Error('StartingClient: nobody clicks Retry');
  }

  enter(state: ClientState): void {
    this.state = state;
    for (const listener of this.#listeners) listener(state);
  }
}

const refusing = (): FakeKapsleClient => {
  const client = new FakeKapsleClient();
  client.answer(USER, 'get', NO_USER);
  return client;
};
const asks = ({ requests }: FakeKapsleClient): number =>
  requests.filter(({ op, address }) => op === 'get' && address === USER).length;
const english = (banner: HostBanner | undefined): string | undefined =>
  banner === undefined ? undefined : resolveText(banner.text, ['en']);
/** The action of the connection banner. */
function retryOf(banner: HostBanner | undefined) {
  if (banner?.kind !== 'connection') throw new Error(`it shows ${String(banner?.kind)}`);
  return banner.action;
}

describe('createHostBanners', () => {
  it('[34-02-01 §10] `no-user` raises the no-auth one, with the text and the action of §7', async () => {
    const { banner } = createHostBanners(refusing());
    await flush();

    const shown = banner.value;
    if (shown?.kind !== 'no-auth') throw new Error(`it shows ${String(shown?.kind)}`);
    expect(english(shown)).toBe(
      'Anyone on your network, and any website they open, can control this node',
    );
    expect(resolveText(shown.action.label, ['en'])).toBe('Set up access');
    expect(shown.action.to).toBe('/apps/access');
  });

  it.each([[[]], [['menu', 'settings.l10n.lang']]])(
    '[34-02-01 §10] an answer with keys raises none: %j',
    async (keys) => {
      const client = new FakeKapsleClient();
      client.answer(USER, 'get', keys);

      const { banner } = createHostBanners(client);
      await flush();

      expect(asks(client)).toBe(1);
      expect(banner.value).toBeUndefined();
    },
  );

  it.each<WireError>([
    { kind: 'forbidden', detail: '' },
    { kind: 'timeout', detail: '' },
    { kind: 'inspector', code: 'limit-exceeded' },
    { kind: 'acme', code: 'no-user' },
  ])('[34-02-01 §10] any other error raises none: %j', async (error) => {
    const client = new FakeKapsleClient();
    client.answer(USER, 'get', new ClientError(error));

    const { banner } = createHostBanners(client);
    await flush();

    expect(asks(client)).toBe(1);
    expect(banner.value).toBeUndefined();
  });

  it('[34-02-01 §7] it asks once after each server hello', async () => {
    const client = refusing();
    createHostBanners(client);
    await flush();
    expect(asks(client)).toBe(1);

    client.drop();
    await flush();
    expect(asks(client)).toBe(1);

    client.restore();
    await flush();
    expect(asks(client)).toBe(2);
  });

  it('[34-02-01 §10] a lost connection replaces it, and it is back after the reconnect', async () => {
    const client = refusing();
    const { banner } = createHostBanners(client);
    await flush();
    expect(banner.value?.kind).toBe('no-auth');

    client.drop();
    await flush();
    expect(banner.value?.kind).toBe('connection');

    client.restore();
    await flush();
    expect(banner.value?.kind).toBe('no-auth');
  });

  it('[34-02-01 §7] when the answer after the reconnect has keys there is no banner', async () => {
    const client = refusing();
    const { banner } = createHostBanners(client);
    await flush();

    client.drop();
    client.answer(USER, 'get', []);
    client.restore();
    await flush();

    expect(banner.value).toBeUndefined();
  });

  it('[34 §3] `reconnecting` gives the connection banner, with the text and action of 34-02-01 §7', async () => {
    const client = refusing();
    const { banner } = createHostBanners(client);
    await flush();

    client.drop();

    expect(english(banner.value)).toBe('Connection lost · reconnecting');
    expect(resolveText(retryOf(banner.value)?.label ?? '', ['en'])).toBe('Retry');
  });

  it('[34-02-01 §10] Retry calls `reconnect()` of the client, once per click', async () => {
    const client = refusing();
    const { banner } = createHostBanners(client);
    await flush();
    client.drop();
    expect(client.reconnects).toBe(0);

    retryOf(banner.value)?.run();
    expect(client.reconnects).toBe(1);
    retryOf(banner.value)?.run();
    expect(client.reconnects).toBe(2);
  });

  it.each([
    ['open', () => undefined],
    [
      'reconnecting',
      (client: FakeKapsleClient) => {
        client.drop();
      },
    ],
  ] as const)('[34-02-01 §10] `closed` after `%s` has no Retry', async (_state, before) => {
    const client = refusing();
    const { banner } = createHostBanners(client);
    await flush();
    before(client);

    client.close();

    expect(english(banner.value)).toBe('Connection lost');
    expect(retryOf(banner.value)).toBeUndefined();
  });

  it('[34 §3] the first `connecting` gives none, and nothing is asked before the hello', async () => {
    const client = new StartingClient();
    const { banner } = createHostBanners(client);
    await flush();
    expect(banner.value).toBeUndefined();
    expect(client.asked).toEqual([]);

    client.enter('open');
    await flush();
    expect(client.asked).toEqual([USER]);
    expect(banner.value?.kind).toBe('no-auth');
  });

  it('[34-02-01 §7] after `stop` it follows nothing', async () => {
    const client = refusing();
    const banners = createHostBanners(client);
    await flush();

    banners.stop();
    client.drop();
    client.restore();
    await flush();

    expect(banners.banner.value?.kind).toBe('no-auth');
    expect(asks(client)).toBe(1);
  });
});
