import type { KapsleClient, LocalizedText } from '@kapsle/client';
import type { Tone } from '@kapsle/ui-sdk';
import type { ShallowRef } from 'vue';

interface BannerText {
  readonly tone: Tone;
  readonly text: LocalizedText;
}

/** The banner of the host, on every screen (34-02-01 §7). */
export type HostBanner =
  | (BannerText & { readonly kind: 'connection' })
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

/**
 * `reconnecting` and `closed` give the connection banner; the first `connecting` does not. After each
 * server hello it GETs `$ext.inspector.user`: only the refusal `no-user` means no auth (34 §5).
 */
export function createHostBanners(
  client: Pick<KapsleClient, 'state' | 'onState' | 'get'>,
): HostBanners {
  throw new Error(`NotImplemented: createHostBanners over a client that is ${client.state}`);
}
