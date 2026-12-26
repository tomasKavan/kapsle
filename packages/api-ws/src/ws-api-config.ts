import type { PluginRef } from '@kapsle/module-sdk';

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
