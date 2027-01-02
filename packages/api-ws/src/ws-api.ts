import { hostname } from 'node:os';
import { join } from 'node:path';

import { apiId, type InstanceContext, type ModuleInstance } from '@kapsle/module-sdk';
import type {
  ExtensionContexts,
  HostedExtension,
  WsExtensionDescriptor,
  WsKit,
  WsListener,
  WsListenerOptions,
} from '@kapsle/ws-kit';

import { ownVersion } from './own-version.js';
import type { WsApiConfig, WsLimitsConfig } from './ws-api-config.js';

/** 29 §9 */
const DEFAULT_LISTEN = { host: '0.0.0.0', port: 8401 } as const;

/** The limits of the config as `ws-kit` takes them; one left out stays out. */
function limitOptions({
  maxSessions,
  highWaterBytes,
  stallMs,
  maxMessageBytes,
  maxSubscriptions,
  defaultTimeoutMs,
  maxTimeoutMs,
}: WsLimitsConfig): Pick<
  WsListenerOptions,
  'maxSessions' | 'highWaterBytes' | 'stallMs' | 'limits'
> {
  return {
    ...(maxSessions === undefined ? {} : { maxSessions }),
    ...(highWaterBytes === undefined ? {} : { highWaterBytes }),
    ...(stallMs === undefined ? {} : { stallMs }),
    limits: {
      ...(maxMessageBytes === undefined ? {} : { maxMessageBytes }),
      ...(maxSubscriptions === undefined ? {} : { maxSubscriptions }),
      ...(defaultTimeoutMs === undefined ? {} : { defaultTimeoutMs }),
      ...(maxTimeoutMs === undefined ? {} : { maxTimeoutMs }),
    },
  };
}

/** The instance of a `ws` api over the listener of `ws-kit` (29 §3). */
export function createWsApi(ctx: InstanceContext, ws: WsKit['ws']): ModuleInstance<WsApiConfig> {
  let options: WsListenerOptions | undefined;
  let listener: WsListener | undefined;

  /** In list order, which is the onion order (33 §7). */
  const createExtensions = async (
    contexts: ExtensionContexts,
    refs: WsApiConfig['extensions'],
  ): Promise<readonly HostedExtension[]> => {
    const extensions: HostedExtension[] = [];
    for (const { use, config } of refs) {
      const descriptor = await ctx.plugins.resolve<WsExtensionDescriptor<unknown>>(
        'ws-extension',
        use,
      );
      extensions.push(contexts.create(use, descriptor, descriptor.config.codec.decode(config)));
    }
    return extensions;
  };

  return {
    async configure(config) {
      const id = apiId(ctx.id);
      const { messaging, clock, calendar, log, plugins } = ctx;
      const { host, port, tls } = config.listen ?? { ...DEFAULT_LISTEN, tls: undefined };
      const scheme = tls === undefined ? 'http' : 'https';
      const contexts = ws.createExtensionContexts({
        apiId: id,
        publicUrl: config.publicUrl ?? `${scheme}://${hostname()}:${String(port)}`,
        extensions: config.extensions.map(({ use }) => use),
        messaging,
        plugins,
        clock,
        log,
      });
      const extensions = await createExtensions(contexts, config.extensions);
      // One by one in list order; `main` limits the whole `configure` (33 §7, 02 §8).
      for (const { extension } of extensions) await extension.configure?.();
      options = {
        apiId: id,
        kapsleVersion: ownVersion,
        messaging,
        clock,
        calendar,
        log,
        contexts,
        extensions,
        listen: { host, port, ...(tls === undefined ? {} : { tls }) },
        ...(config.publicUrl === undefined ? {} : { publicUrl: config.publicUrl }),
        trustedProxies: config.trustedProxies,
        mdns: config.mdns,
        upload: { dir: join(ctx.stateDir, 'tmp', 'uploads'), ...config.upload },
        ...limitOptions(config.limits ?? {}),
      };
    },
    async start() {
      if (options === undefined) throw new Error('start before configure');
      listener = ws.createWsListener(options);
      await listener.start();
    },
    async drain() {
      await listener?.drain();
    },
    async stop() {
      await listener?.stop();
    },
  };
}
