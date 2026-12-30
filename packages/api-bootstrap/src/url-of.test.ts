import { describe, expect, it } from 'vitest';

import { urlOf, type WsEntry } from './url-of.js';

const entry = (listen: Partial<WsEntry['listen']> = {}, publicUrl?: string): WsEntry => ({
  listen: { host: '192.168.1.10', port: 8401, ...listen },
  ...(publicUrl !== undefined && { publicUrl }),
});

const at = (e: WsEntry) => urlOf(e, 'box.local');

describe('`urlOf`', () => {
  it('[03 §8] `publicUrl` wins', () => {
    expect(at(entry({}, 'https://byt3.t86.cz:8401'))).toBe('https://byt3.t86.cz:8401');
  });

  it('[03 §8] an unchanged `publicUrl` with a new port gives the same URL', () => {
    const publicUrl = 'https://byt3.t86.cz';

    expect(at(entry({ port: 9000 }, publicUrl))).toBe(at(entry({ port: 8401 }, publicUrl)));
  });

  it('[03 §8] without `publicUrl` the URL follows host and port', () => {
    expect(at(entry())).toBe('http://192.168.1.10:8401/');
    expect(at(entry({ port: 9000 }))).toBe('http://192.168.1.10:9000/');
    expect(at(entry({ host: '10.0.0.2' }))).toBe('http://10.0.0.2:8401/');
  });

  it.each(['0.0.0.0', '::'])(
    '[03 §8] the wildcard host %s keeps the hostname of the browser',
    (host) => {
      expect(at(entry({ host }))).toBe('http://box.local:8401/');
    },
  );

  it('[03 §7] the scheme is `https` with `listen.tls`', () => {
    const tls = { certFile: 'c', keyFile: 'k' };

    expect(at(entry({ tls }))).toBe('https://192.168.1.10:8401/');
  });
});
