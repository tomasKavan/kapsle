import {
  ClientError,
  type ClientState,
  type KapsleClient,
  type LocalizedText,
} from '@kapsle/client';
import type { Tone } from '@kapsle/ui-sdk';
import { shallowRef, type ShallowRef } from 'vue';

interface BannerText {
  readonly tone: Tone;
  readonly text: LocalizedText;
}

/** The banner of the host, on every screen (34-02-01 §7). */
export type HostBanner =
  | (BannerText & {
      readonly kind: 'connection';
      /** Retry. None with a `closed` client, which does not connect again. */
      readonly action?: { readonly label: LocalizedText; run(): void };
    })
  | (BannerText & {
      readonly kind: 'no-auth';
      /** `to` is a path of the router. */
      readonly action: { readonly label: LocalizedText; readonly to: string };
    });

/** Follows what the host banner is about: the first that holds of connection and no auth. */
export interface HostBanners {
  readonly banner: Readonly<ShallowRef<HostBanner | undefined>>;
  stop(): void;
}

const CLOSED: HostBanner = {
  kind: 'connection',
  tone: 'error',
  text: { en: 'Connection lost' },
};
const NO_AUTH: HostBanner = {
  kind: 'no-auth',
  tone: 'warning',
  text: { en: 'Anyone on your network, and any website they open, can control this node' },
  action: { label: { en: 'Set up access' }, to: '/apps/access' },
};

const isNoUser = (error: unknown): boolean =>
  error instanceof ClientError &&
  'code' in error.error &&
  error.error.kind === 'inspector' &&
  error.error.code === 'no-user';

function connectionBanner(
  state: ClientState,
  client: Pick<KapsleClient, 'reconnect'>,
): HostBanner | undefined {
  switch (state) {
    case 'connecting':
    case 'open':
      return undefined;
    case 'reconnecting':
      return {
        kind: 'connection',
        tone: 'warning',
        text: { en: 'Connection lost · reconnecting' },
        action: {
          label: { en: 'Retry' },
          run: () => {
            client.reconnect();
          },
        },
      };
    case 'closed':
      return CLOSED;
  }
}

/**
 * `reconnecting` and `closed` give the connection banner; the first `connecting` does not. After each
 * server hello it GETs `$ext.inspector.user`: only the refusal `no-user` means no auth (34 §5).
 */
export function createHostBanners(
  client: Pick<KapsleClient, 'state' | 'onState' | 'get' | 'reconnect'>,
): HostBanners {
  const banner = shallowRef<HostBanner>();
  /** Counts the states, so an answer of an earlier session is known. */
  let current = 0;

  const ask = async (): Promise<void> => {
    const asked = current;
    try {
      await client.get('$ext.inspector.user');
    } catch (error) {
      if (asked === current && isNoUser(error)) banner.value = NO_AUTH;
    }
  };
  const enter = (state: ClientState): void => {
    current += 1;
    banner.value = connectionBanner(state, client);
    if (state === 'open') void ask();
  };

  const unfollow = client.onState(enter);
  enter(client.state);
  return {
    banner,
    stop: () => {
      current += 1;
      unfollow();
    },
  };
}
