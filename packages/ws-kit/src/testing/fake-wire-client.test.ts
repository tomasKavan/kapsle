import { describe, expect, it } from 'vitest';

import type { WireConnection } from '../wire-connection.js';
import { FakeWireClient } from './fake-wire-client.js';

/** The server side of one connection, played by the test. */
function server(): {
  client: FakeWireClient;
  conn: WireConnection;
  frames: unknown[];
  closes: { code: number; reason: string }[];
} {
  const frames: unknown[] = [];
  const closes: { code: number; reason: string }[] = [];
  const accepted: WireConnection[] = [];
  const client = new FakeWireClient({
    acceptConnection: (conn) => {
      accepted.push(conn);
      conn.onFrame((frame) => {
        frames.push(JSON.parse(frame));
      });
      conn.onClose((code, reason) => {
        closes.push({ code, reason });
      });
    },
  });
  const [conn] = accepted;
  if (conn === undefined) throw new Error('the client did not connect');
  return { client, conn, frames, closes };
}

/** The `id` of each request frame. */
function ids(frames: readonly unknown[]): string[] {
  return frames.map((f) =>
    typeof f === 'object' && f !== null && 'id' in f ? String(f.id) : 'none',
  );
}

describe('FakeWireClient', () => {
  it('[33 §13.1] hello() sends a ClientHello of v 1 with the extra keys', () => {
    const s = server();

    s.client.hello({ lang: 'cs' });

    expect(s.frames).toEqual([{ type: 'hello', v: 1, lang: 'cs' }]);
  });

  it('[33 §13.1] send() passes any frame', () => {
    const s = server();
    const messages = [7, null, [1], {}, { type: 'auth' }, { id: 'x', method: 'GET' }];

    for (const msg of messages) s.client.send(msg);

    expect(s.frames).toEqual(messages);
  });

  it('[33 §13.1] request() uses a fresh id and resolves with the response of that id', async () => {
    const s = server();
    const one = s.client.request('ONB:2.unipi.ro.04', 'GET');
    const two = s.client.request('ONB:2.unipi.ro.04', 'SET', true);
    const [idOne = '', idTwo = ''] = ids(s.frames);
    expect(idOne).not.toBe(idTwo);
    expect(s.frames).toEqual([
      { id: idOne, address: 'ONB:2.unipi.ro.04', method: 'GET' },
      { id: idTwo, address: 'ONB:2.unipi.ro.04', method: 'SET', payload: true },
    ]);

    s.conn.send(JSON.stringify({ re: idTwo, ok: true, body: 2 }));
    s.conn.send(JSON.stringify({ re: idOne, ok: true, body: 1 }));

    await expect(one).resolves.toEqual({ re: idOne, ok: true, body: 1 });
    await expect(two).resolves.toEqual({ re: idTwo, ok: true, body: 2 });
  });

  it('[33 §13.1] received holds every server frame in order', () => {
    const s = server();
    const messages = [
      { type: 'auth_required' },
      { re: 'x', ok: true, body: null },
      { address: 'a' },
    ];

    for (const msg of messages) s.conn.send(JSON.stringify(msg));

    expect(s.client.received).toEqual(messages);
  });

  it('[33 §13.1] closed is null, then code and reason, whichever side closed', async () => {
    const byServer = server();
    const byClient = server();
    expect(byServer.client.closed).toBeNull();
    expect(byClient.client.closed).toBeNull();

    byServer.conn.close(4401, 'no auth');
    byClient.client.close(1000, 'bye');
    await Promise.resolve();

    expect(byServer.client.closed).toEqual({ code: 4401, reason: 'no auth' });
    expect(byClient.client.closed).toEqual({ code: 1000, reason: 'bye' });
    expect(byClient.closes).toEqual([{ code: 1000, reason: 'bye' }]);
  });
});
