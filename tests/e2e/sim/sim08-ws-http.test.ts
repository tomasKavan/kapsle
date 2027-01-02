import type { HttpRoute, Session, WsExtension } from '@kapsle/ws-kit';
import { expect } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import {
  client,
  http,
  openSession,
  serving,
  startListener,
  textRoute,
  upgradeStatus,
  type ListenerSetup,
} from '../harness/ws.js';

const config = makeConfig({
  id: 'ws-http',
  title: 'the HTTP side of a listener',
  description: 'Health, extension routes, trusted proxies and the .local redirect (33 §8, §13)',
});

const PUBLIC_URL = 'https://byt3.t86.cz:8401';

/** A route that answers with what it got: `req.url` and `from.ip`. */
function probe(method: HttpRoute['method'] = 'GET'): HttpRoute {
  return {
    method,
    path: '/probe',
    handle: (req, from) => Promise.resolve(Response.json({ url: req.url, ip: from.ip })),
  };
}

/** A listener with {@link probe}; `ask` returns what the route saw. */
async function probed(setup: ListenerSetup) {
  const listener = await startListener({ extensions: [serving(probe())], ...setup });
  const ask = async (headers: Readonly<Record<string, string>>): Promise<unknown> => {
    const answer = await http({
      port: listener.port,
      host: setup.listen?.host ?? '127.0.0.1',
      path: '/probe',
      headers,
    });
    expect(answer.status).toBe(200);
    return JSON.parse(answer.body);
  };
  return { ...listener, ask };
}

/** `ip` of the upgrade of a session that sends `headers`. */
async function sessionIp(setup: ListenerSetup, headers: Record<string, string>): Promise<string> {
  const sessions: Session[] = [];
  const recorder: WsExtension = {
    onConnection: (session) => {
      sessions.push(session);
      return Promise.resolve();
    },
  };
  const { port } = await startListener({ ...setup, extensions: [recorder] });
  await openSession(port, { headers });
  return sessions[0]?.upgrade.ip ?? '';
}

e2e(config, (test) => {
  test('[33 §8] GET /health answers 200 and runs no extension hook', async () => {
    const hooks: string[] = [];
    const nosy: WsExtension = {
      onConnection: () => {
        hooks.push('onConnection');
        return Promise.reject(new Error('not for health'));
      },
      onMessage: () => {
        hooks.push('onMessage');
      },
      onClose: () => {
        hooks.push('onClose');
      },
    };
    const { port } = await startListener({ extensions: [nosy] });

    const answer = await http({ port, path: '/health' });

    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ ok: true });
    expect(hooks).toEqual([]);
  });

  test('[33 §8] anything else gets 404', async () => {
    const { port } = await startListener({
      extensions: [serving(textRoute('/page', 'page'), textRoute('/submit', 'ok', 'POST'))],
    });
    const calls = [
      ['GET', '/'],
      ['GET', '/nothing'],
      ['GET', '/page/more'],
      ['GET', '/submit'],
      ['POST', '/page'],
      ['PUT', '/page'],
      ['POST', '/health'],
      ['GET', '/ws'],
    ] as const;

    for (const [method, path] of calls) {
      expect((await http({ port, method, path })).status, `${method} ${path}`).toBe(404);
    }
    for (const path of ['/', '/page', '/health', '/nothing']) {
      expect(await upgradeStatus(`ws://127.0.0.1:${String(port)}${path}`), path).toBe(404);
    }
  });

  test('[33 §8] a route gets the web Request and its Response reaches the client', async () => {
    let got: object | undefined;
    const route: HttpRoute = {
      method: 'POST',
      path: '/auth/login',
      handle: async (req, from) => {
        const url = new URL(req.url);
        got = {
          web: req instanceof Request,
          method: req.method,
          path: url.pathname,
          next: url.searchParams.get('next'),
          header: req.headers.get('x-kapsle-test'),
          body: await req.text(),
          ip: from.ip,
        };
        return new Response('vítej', {
          status: 201,
          headers: [
            ['x-answer', 'yes'],
            ['set-cookie', 'a=1; HttpOnly'],
            ['set-cookie', 'b=2; Secure'],
          ],
        });
      },
    };
    const { port } = await startListener({ extensions: [serving(route)] });

    const answer = await http({
      port,
      method: 'POST',
      path: '/auth/login?next=%2Fui%2F',
      headers: { 'x-kapsle-test': 'abc' },
      body: 'heslo=žluťoučký',
    });

    expect(got).toEqual({
      web: true,
      method: 'POST',
      path: '/auth/login',
      next: '/ui/',
      header: 'abc',
      body: 'heslo=žluťoučký',
      ip: '127.0.0.1',
    });
    expect(answer.status).toBe(201);
    expect(answer.headers['x-answer']).toBe('yes');
    expect(answer.headers['set-cookie']).toEqual(['a=1; HttpOnly', 'b=2; Secure']);
    expect(answer.body).toBe('vítej');
  });

  test('[33 §8] a trailing `*` matches the rest, also an empty one; not the query', async () => {
    const { port } = await startListener({
      extensions: [serving(textRoute('/ui/*', 'ui'), textRoute('/exact', 'exact'))],
    });

    for (const path of ['/ui/', '/ui/app.js', '/ui/a/b/c?x=1']) {
      expect(await http({ port, path }), path).toMatchObject({ status: 200, body: 'ui' });
    }
    expect(await http({ port, path: '/exact?next=/ui/' })).toMatchObject({ body: 'exact' });
    expect((await http({ port, path: '/ui' })).status).toBe(404);
    expect((await http({ port, path: '/other?/ui/' })).status).toBe(404);
  });

  test('[33 §13] the longest path wins', async () => {
    const routes = serving(
      textRoute('/ui/*', 'rest'),
      textRoute('/ui/plugins.json', 'list'),
      textRoute('/ui/plugins/*', 'plugin'),
    );
    const { port } = await startListener({ extensions: [routes] });
    const body = async (path: string) => (await http({ port, path })).body;

    expect(await body('/ui/plugins.json')).toBe('list');
    expect(await body('/ui/plugins/a.js')).toBe('plugin');
    expect(await body('/ui/plugins')).toBe('rest');
  });

  test('[33 §13] a body above maxMessageBytes gets 413 and never reaches the route', async () => {
    const lengths: number[] = [];
    const route: HttpRoute = {
      method: 'POST',
      path: '/take',
      handle: async (req) => {
        lengths.push((await req.text()).length);
        return new Response('taken');
      },
    };
    const { port } = await startListener({
      limits: { maxMessageBytes: 1024 },
      extensions: [serving(route)],
    });
    const post = async (bytes: number, chunked: boolean) => {
      const call = { port, method: 'POST', path: '/take', body: 'a'.repeat(bytes), chunked };
      return (await http(call)).status;
    };

    expect(await post(1025, false)).toBe(413);
    expect(await post(1025, true)).toBe(413);
    expect(lengths).toEqual([]);

    expect(await post(1024, false)).toBe(200);
    expect(await post(1024, true)).toBe(200);
    expect(lengths).toEqual([1024, 1024]);
  });

  test('[33 §13] X-Forwarded-Proto makes req.url https: only from a trusted proxy', async () => {
    const headers = { host: 'node.example', 'x-forwarded-proto': 'https' };
    const trusting = await probed({ trustedProxies: ['127.0.0.1'] });
    const other = await probed({ trustedProxies: ['10.9.9.9'] });
    const none = await probed({});

    expect(await trusting.ask(headers)).toMatchObject({ url: 'https://node.example/probe' });
    expect(await other.ask(headers)).toMatchObject({ url: 'http://node.example/probe' });
    expect(await none.ask(headers)).toMatchObject({ url: 'http://node.example/probe' });
  });

  test('[33 §13] a handle that throws or rejects gets 500 with an empty body, logged', async () => {
    const boom: HttpRoute = {
      method: 'GET',
      path: '/throws',
      handle: () => {
        throw new Error('secret detail');
      },
    };
    const reject: HttpRoute = {
      method: 'GET',
      path: '/rejects',
      handle: () => Promise.reject(new Error('secret detail')),
    };
    const { port, log } = await startListener({ extensions: [serving(boom, reject)] });
    const failures = () => log.entries.filter(({ level }) => level === 'error' || level === 'warn');

    for (const [i, path] of ['/throws', '/rejects'].entries()) {
      expect(await http({ port, path }), path).toMatchObject({ status: 500, body: '' });
      expect(failures()).toHaveLength(i + 1);
    }
    expect((await http({ port, path: '/health' })).status).toBe(200);
  });

  test("[33 §8] X-Forwarded-Host sets req.url's host from a trusted proxy only", async () => {
    const headers = { host: 'node.example:8401', 'x-forwarded-host': 'byt3.t86.cz' };
    const trusting = await probed({ trustedProxies: ['127.0.0.1'] });
    const none = await probed({});

    expect(await trusting.ask(headers)).toMatchObject({ url: 'http://byt3.t86.cz/probe' });
    expect(await none.ask(headers)).toMatchObject({ url: 'http://node.example:8401/probe' });
  });

  test('[33 §8] X-Forwarded-For sets the ip from a trusted proxy only', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.9' };
    const trusting = { trustedProxies: ['127.0.0.1'] };

    expect(await (await probed(trusting)).ask(headers)).toMatchObject({ ip: '203.0.113.9' });
    expect(await (await probed({})).ask(headers)).toMatchObject({ ip: '127.0.0.1' });
    expect(await sessionIp(trusting, headers)).toBe('203.0.113.9');
    expect(await sessionIp({}, headers)).toBe('127.0.0.1');
  });

  test('[33 §8] in a chain the ip is the rightmost address that is no trusted proxy', async () => {
    const headers = { 'x-forwarded-for': '198.51.100.1, 203.0.113.9, 10.0.0.2' };
    const setup = { trustedProxies: ['127.0.0.1', '10.0.0.2'] };

    expect(await (await probed(setup)).ask(headers)).toMatchObject({ ip: '203.0.113.9' });
    expect(await sessionIp(setup, headers)).toBe('203.0.113.9');
  });

  test('[33 §8] trustedProxies takes IPv4 addresses and CIDRs', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.9, 10.200.3.4' };
    const inside = await probed({ trustedProxies: ['127.0.0.0/8', '10.0.0.0/8'] });
    const outside = await probed({ trustedProxies: ['127.0.0.2/32', '10.0.0.0/8'] });

    expect(await inside.ask(headers)).toMatchObject({ ip: '203.0.113.9' });
    expect(await outside.ask(headers)).toMatchObject({ ip: '127.0.0.1' });
  });

  test('[33 §8] trustedProxies takes IPv6 addresses and CIDRs', async () => {
    const listen = { host: '::1', port: 0 };
    const headers = { 'x-forwarded-for': '2001:db8::9, fd00::2' };
    const single = await probed({ listen, trustedProxies: ['::1', 'fd00::2'] });
    const ranges = await probed({ listen, trustedProxies: ['::1/128', 'fd00::/8'] });
    const outside = await probed({ listen, trustedProxies: ['fd00::/8'] });

    expect(await single.ask(headers)).toMatchObject({ ip: '2001:db8::9' });
    expect(await ranges.ask(headers)).toMatchObject({ ip: '2001:db8::9' });
    expect(await outside.ask(headers)).toMatchObject({ ip: '::1' });
  });

  test('[33 §13] without publicUrl a GET with a .local Host is answered on that name', async () => {
    const { port } = await startListener({ extensions: [serving(probe())] });
    const headers = { host: 'byt3.local:8401' };

    const page = await http({ port, path: '/probe?tab=1', headers });
    expect(page.status).toBe(200);
    expect(page.headers).not.toHaveProperty('location');
    expect(JSON.parse(page.body)).toMatchObject({ url: 'http://byt3.local:8401/probe?tab=1' });

    const health = await http({ port, path: '/health', headers });
    expect(health.status).toBe(200);
    expect(health.headers).not.toHaveProperty('location');
  });

  test('[33 §13] a GET with a .local Host gets 308 to the same path on publicUrl', async () => {
    const { port } = await startListener({
      publicUrl: `${PUBLIC_URL}/`,
      extensions: [serving(textRoute('/ui/*', 'ui'))],
    });

    for (const [host, path] of [
      ['byt3.local:8401', '/ui/apps/?tab=1&x=%20y'],
      ['byt3.local', '/health'],
    ] as const) {
      const answer = await http({ port, path, headers: { host } });
      expect(answer.status, path).toBe(308);
      expect(answer.headers.location).toBe(`${PUBLIC_URL}${path}`);
    }
  });

  test('[33 §8] an upgrade or a POST with a .local Host is not redirected', async () => {
    const { port } = await startListener({
      publicUrl: PUBLIC_URL,
      extensions: [serving(textRoute('/submit', 'ok', 'POST'))],
    });
    const headers = { host: 'byt3.local:8401' };

    const session = client(`ws://127.0.0.1:${String(port)}/ws`, { headers });
    await session.opened;

    expect(await http({ port, method: 'POST', path: '/submit', headers })).toMatchObject({
      status: 200,
      body: 'ok',
    });
  });

  test('[30 §12] a publicUrl that is .local is not redirected to itself', async () => {
    const { port } = await startListener({
      publicUrl: 'http://byt3.local:8401',
      extensions: [serving(textRoute('/page', 'page'))],
    });
    const get = (host: string) => http({ port, path: '/page', headers: { host } });

    expect(await get('byt3.local:8401')).toMatchObject({ status: 200, body: 'page' });
    const other = await get('other.local:8401');
    expect(other.status).toBe(308);
    expect(other.headers.location).toBe('http://byt3.local:8401/page');
  });
});
