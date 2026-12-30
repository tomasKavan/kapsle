import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';

import { createKit, driverId, type Value } from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import {
  ws,
  type ExtensionContexts,
  type ExtensionContextsOptions,
  type WsExtensionDescriptor,
  type WsKit,
  type WsListenerOptions,
} from '@kapsle/ws-kit';
import { describe, expect, it } from 'vitest';

import { wsPlugin } from './index.js';

const { Values } = createKit('device');
const STATE_DIR = '/var/lib/kapsle';

/** A `ws` kit that opens nothing and records what `api-ws` hands to it. */
function recordingKit() {
  const listeners: WsListenerOptions[] = [];
  const contextOptions: ExtensionContextsOptions[] = [];
  const contexts: ExtensionContexts[] = [];
  /** Every extension made, in order. */
  const created: { readonly id: string; readonly config: unknown }[] = [];
  /** What reached a listener, in order. */
  const calls: string[] = [];
  const kit: WsKit['ws'] = {
    refusal: (code, reason) => ws.refusal(code, reason),
    createExtensionContexts(options) {
      contextOptions.push(options);
      const made: ExtensionContexts = {
        create(id, _descriptor, config) {
          created.push({ id, config });
          return { id, extension: {} };
        },
      };
      contexts.push(made);
      return made;
    },
    createSessionHost() {
      throw new Error('the listener builds its own session host');
    },
    createWsListener(options) {
      listeners.push(options);
      return {
        start: () => {
          calls.push('start');
          return Promise.resolve(options.listen.port);
        },
        drain: () => {
          calls.push('drain');
          return Promise.resolve();
        },
        stop: () => {
          calls.push('stop');
          return Promise.resolve();
        },
      };
    },
  };
  return { kit, listeners, contextOptions, contexts, created, calls };
}

const extension: WsExtensionDescriptor<{ readonly name: string }> = {
  meta: { label: { en: 'Fixture' } },
  config: Values.struct({ name: Values.string({ default: 'unnamed' }) }),
  create: () => ({}),
};

/** The api `ws` with `wire` as its config, not yet configured. */
async function make(wire: Value = {}) {
  const recorded = recordingKit();
  const plugins = new FakePluginRegistry()
    .add('ws-extension', 'first', extension)
    .add('ws-extension', 'second', extension);
  const descriptor = await wsPlugin(
    createKit<WsKit>('api', { hostKits: { driver: {}, api: { ws: recorded.kit } }, plugins }),
  );
  const ctx = fakeContext({ id: driverId('ws'), type: 'ws', stateDir: STATE_DIR, plugins });
  const instance = descriptor.createInstance(ctx);
  const config = descriptor.config.codec.decode(wire);
  return { ...recorded, ctx, instance, configure: () => instance.configure(config) };
}

/** Configures and starts; returns also what the one listener was built from. */
async function started(wire: Value = {}) {
  const api = await make(wire);
  await api.configure();
  await api.instance.start();
  const [options, ...more] = api.listeners;
  if (options === undefined || more.length > 0) throw new Error('not one listener');
  return { ...api, options };
}

describe('the api `ws`', () => {
  it('[29 §9] without `listen` it listens on 0.0.0.0:8401, without TLS', async () => {
    const { options } = await started();

    expect(options.listen).toMatchObject({ host: '0.0.0.0', port: 8401 });
    expect(options.listen.tls).toBeUndefined();
  });

  it('[29 §9] `listen` sets host, port and TLS', async () => {
    const listen = { host: '127.0.0.1', port: 9000, tls: { certFile: 'c', keyFile: 'k' } };

    const { options } = await started({ listen });

    expect(options.listen).toEqual(listen);
  });

  it('[33 §2] the listener gets the api id, its messaging and the version of api-ws', async () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );

    const { options, ctx } = await started();

    expect(options.apiId).toBe('ws');
    expect(options.messaging).toBe(ctx.messaging);
    expect(options.clock).toBe(ctx.clock);
    expect(manifest).toMatchObject({ version: options.kapsleVersion });
  });

  it('[33 §10] limits, publicUrl, trustedProxies and mdns reach ws-kit', async () => {
    const limits = {
      maxMessageBytes: 2048,
      maxSubscriptions: 3,
      defaultTimeoutMs: 100,
      maxTimeoutMs: 200,
    };

    const { options, contextOptions } = await started({
      publicUrl: 'https://byt3.t86.cz:8401',
      trustedProxies: ['10.0.0.0/8'],
      mdns: false,
      limits: { ...limits, maxSessions: 2, highWaterBytes: 4096, stallMs: 500 },
    });

    expect(options.limits).toMatchObject(limits);
    expect(options).toMatchObject({
      maxSessions: 2,
      highWaterBytes: 4096,
      stallMs: 500,
      publicUrl: 'https://byt3.t86.cz:8401',
      trustedProxies: ['10.0.0.0/8'],
      mdns: false,
    });
    expect(contextOptions.map((o) => o.publicUrl)).toEqual(['https://byt3.t86.cz:8401']);
  });

  it.each<[string, Value]>([
    ['http', { extensions: [{ use: 'first' }] }],
    ['https', { extensions: [{ use: 'first' }], listen: { tls: { certFile: 'c', keyFile: 'k' } } }],
  ])('[33 §10] without publicUrl, extensions see %s://<hostname>:<port>', async (scheme, wire) => {
    const { contextOptions } = await started(wire);

    expect(contextOptions.map((o) => o.publicUrl)).toEqual([`${scheme}://${hostname()}:8401`]);
  });

  it('[33 §9] uploads go to <ctx.stateDir>/tmp/uploads, ws-kit adds the api id', async () => {
    const { options } = await started();

    expect(options.upload?.dir).toBe(`${STATE_DIR}/tmp/uploads`);
    expect(options.upload?.maxBytes ?? 50 * 2 ** 20).toBe(50 * 2 ** 20);
    expect(options.upload?.maxRefs ?? 2).toBe(2);
  });

  it('[33 §9] the upload config reaches ws-kit', async () => {
    const { options } = await started({ upload: { maxBytes: 1024, maxRefs: 4 } });

    expect(options.upload).toEqual({ dir: `${STATE_DIR}/tmp/uploads`, maxBytes: 1024, maxRefs: 4 });
  });

  it('[33 §7] extensions are created once at configure, in list order', async () => {
    const api = await make({ extensions: [{ use: 'second' }, { use: 'first' }] });

    await api.configure();
    expect(api.created.map((c) => c.id)).toEqual(['second', 'first']);
    await api.instance.start();

    expect(api.created).toHaveLength(2);
    const [options] = api.listeners;
    expect(options?.extensions.map((e) => e.id)).toEqual(['second', 'first']);
    expect(options?.contexts).toBe(api.contexts[0]);
  });

  it('[33 §7] each extension gets its own config, decoded', async () => {
    const api = await make({
      extensions: [{ use: 'first', config: { name: 'a' } }, { use: 'second' }],
    });

    await api.configure();

    expect(api.created).toEqual([
      { id: 'first', config: { name: 'a' } },
      { id: 'second', config: { name: 'unnamed' } },
    ]);
  });

  it('[29 §3] configure does not listen; start, drain and stop reach the listener', async () => {
    const api = await make();

    await api.configure();
    expect(api.calls).toEqual([]);
    await api.instance.start();
    expect(api.calls).toEqual(['start']);
    await api.instance.drain();
    expect(api.calls).toEqual(['start', 'drain']);
    await api.instance.stop();

    expect(api.calls).toEqual(['start', 'drain', 'stop']);
  });
});
