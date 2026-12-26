import { createKit, type Value } from '@kapsle/module-sdk';
import { ws, type WsKit } from '@kapsle/ws-kit';
import { describe, expect, it } from 'vitest';

import { wsPlugin } from './index.js';

async function codec() {
  const descriptor = await wsPlugin(
    createKit<WsKit>('api', { hostKits: { driver: {}, api: { ws } } }),
  );
  return descriptor.config.codec;
}

describe('the config of a `ws` api', () => {
  it('[33 §10] an empty config passes, with the defaults', async () => {
    const config = await codec();

    expect(config.validate({})).toBe(true);
    expect(config.decode({})).toMatchObject({ trustedProxies: [], mdns: true, extensions: [] });
    expect(config.decode({}).listen).toBeUndefined();
  });

  it('[33 §10] listen defaults to 0.0.0.0 and 8401', async () => {
    const config = await codec();

    expect(config.validate({ listen: {} })).toBe(true);
    expect(config.decode({ listen: {} }).listen).toMatchObject({ host: '0.0.0.0', port: 8401 });
  });

  it('[33 §10] tls needs both files', async () => {
    const config = await codec();

    expect(config.validate({ listen: { tls: { certFile: 'c', keyFile: 'k' } } })).toBe(true);
    expect(config.validate({ listen: { tls: { certFile: 'c' } } })).toBe(false);
    expect(config.validate({ listen: { tls: { keyFile: 'k' } } })).toBe(false);
  });

  it('[33 §10] upload defaults to 50 MiB and 2 refs', async () => {
    const config = await codec();

    expect(config.decode({ upload: {} }).upload).toEqual({ maxBytes: 50 * 2 ** 20, maxRefs: 2 });
  });

  it('[33 §10] every key of the design is accepted and kept', async () => {
    const config = await codec();
    const all = {
      listen: { host: '127.0.0.1', port: 9000 },
      publicUrl: 'https://byt3.t86.cz:8401',
      trustedProxies: ['10.0.0.0/8'],
      mdns: false,
      extensions: [{ use: 'auth', config: { idp: 'auth' } }],
      limits: {
        maxSessions: 2,
        maxMessageBytes: 2048,
        maxSubscriptions: 3,
        defaultTimeoutMs: 100,
        maxTimeoutMs: 200,
        highWaterBytes: 4096,
        stallMs: 500,
      },
      upload: { maxBytes: 1024, maxRefs: 4 },
    };

    expect(config.validate(all)).toBe(true);
    expect(config.decode(all)).toEqual(all);
  });

  it.each<[string, Value]>([
    ['a port above uint16', { listen: { port: 70_000 } }],
    ['a port that is text', { listen: { port: '8401' } }],
    ['a host that is a number', { listen: { host: 1 } }],
    ['a publicUrl that is a number', { publicUrl: 1 }],
    ['trustedProxies that is not a list', { trustedProxies: '10.0.0.1' }],
    ['mdns that is text', { mdns: 'yes' }],
    ['an extension without `use`', { extensions: [{ config: {} }] }],
    ['a limit that is text', { limits: { maxSessions: '1' } }],
    ['upload.maxBytes below zero', { upload: { maxBytes: -1 } }],
    ['upload.maxRefs above uint8', { upload: { maxRefs: 256 } }],
  ])('[33 §10] refuses %s', async (_name, wire) => {
    const config = await codec();

    expect(config.validate(wire)).toBe(false);
  });
});
