import type { CoreKit, PluginRef, ValueType } from '@kapsle/module-sdk';

/** Where a `ws` api listens (33 §10, 29 §9). */
export interface WsListenConfig {
  readonly host: string;
  readonly port: number;
  readonly tls?: { readonly certFile: string; readonly keyFile: string } | undefined;
}

/** The limits a `ws` api overrides; one left out has its default (33 §11). */
export interface WsLimitsConfig {
  readonly maxSessions?: number | undefined;
  readonly maxMessageBytes?: number | undefined;
  readonly maxSubscriptions?: number | undefined;
  readonly defaultTimeoutMs?: number | undefined;
  readonly maxTimeoutMs?: number | undefined;
  readonly highWaterBytes?: number | undefined;
  readonly stallMs?: number | undefined;
}

/** The uploads of a `ws` api (33 §9). */
export interface WsUploadConfig {
  readonly maxBytes: number;
  readonly maxRefs: number;
}

/** The config of a `ws` api (33 §10). */
export interface WsApiConfig {
  readonly listen?: WsListenConfig | undefined;
  readonly publicUrl?: string | undefined;
  readonly trustedProxies: readonly string[];
  readonly mdns: boolean;
  /** In onion order (33 §7). */
  readonly extensions: readonly PluginRef[];
  readonly limits?: WsLimitsConfig | undefined;
  readonly upload?: WsUploadConfig | undefined;
}

/** The schema of {@link WsApiConfig}, over the kit's `Values`. */
export function wsApiConfig(Values: CoreKit['Values']): ValueType<WsApiConfig> {
  const limit = () => Values.optional(Values.uint32());
  return Values.struct({
    listen: Values.optional(
      Values.struct({
        host: Values.string({ default: '0.0.0.0' }),
        port: Values.uint16({ default: 8401 }),
        tls: Values.optional(
          Values.struct({ certFile: Values.string(), keyFile: Values.string() }),
        ),
      }),
    ),
    publicUrl: Values.optional(
      Values.string({ label: 'Public URL', hint: 'https://byt3.t86.cz:8401' }),
    ),
    trustedProxies: Values.array(Values.string({ label: 'IP or CIDR' }), { default: [] }),
    mdns: Values.bool({ default: true }),
    extensions: Values.array(Values.plugin('ws-extension'), { default: [] }),
    // the defaults are ws-kit's (33 §11)
    limits: Values.optional(
      Values.struct({
        maxSessions: limit(),
        maxMessageBytes: limit(),
        maxSubscriptions: limit(),
        defaultTimeoutMs: limit(),
        maxTimeoutMs: limit(),
        highWaterBytes: limit(),
        stallMs: limit(),
      }),
    ),
    upload: Values.optional(
      Values.struct({
        maxBytes: Values.uint32({ default: 50 * 2 ** 20 }),
        maxRefs: Values.uint8({ default: 2 }),
      }),
    ),
  });
}
