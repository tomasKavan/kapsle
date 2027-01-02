import type { Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import type { HttpResponse } from './index.js';
import {
  instance,
  reading,
  startBootstrap,
  view,
  type ApplyAnswer,
  type Bootstrap as Api,
  type Options,
} from './testing/start-bootstrap-fixtures.js';

const always = { enabled: 'always', listen: {} };
const headers = { host: 'box.local:8088' };
const tls = { certFile: '/etc/kapsle/c.pem', keyFile: '/etc/kapsle/k.pem' };

const get = (api: Api) => api.http.request({ headers });
const post = (api: Api, body: Value) =>
  api.http.request({
    method: 'POST',
    path: '/setup',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const header = (response: HttpResponse, name: string) =>
  Object.entries(response.headers).find(([key]) => key.toLowerCase() === name)?.[1];
const json = (response: HttpResponse): unknown => JSON.parse(response.body);

async function posted(answer: ApplyAnswer, options: Options = {}) {
  const api = await startBootstrap(options);
  api.onApply(() => answer);
  const response = await post(api, { port: 8401 });
  return { api, response };
}

const expectPage = (response: HttpResponse) => {
  expect(response.status).toBe(200);
  expect(header(response, 'content-type')).toContain('text/html');
  expect(response.body.match(/<form[\s>]/g)).toHaveLength(1);
};

describe('`GET /`', () => {
  it('[03 §6.3] serves one form page with host, port, tls and publicUrl', async () => {
    const api = await startBootstrap();

    const response = await get(api);

    expectPage(response);
    for (const field of ['host', 'port', 'tls', 'publicUrl']) {
      expect(response.body).toContain(field);
    }
  });

  it('[03 §6.3] the page warns before the form that everyone can control the node', async () => {
    const api = await startBootstrap();

    const { body } = await get(api);

    // what a reader sees before the form: without tags, and with single spaces
    const before = body.slice(body.indexOf('<body'), body.search(/<form[\s>]/));
    expect(before.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ')).toContain(
      'Anyone on your network, and any website they open, can control this node. ' +
        'Set up a login in the Inspector.',
    );
  });

  it('[03 §6.3] the form has no password field', async () => {
    const api = await startBootstrap();

    const response = await get(api);

    expectPage(response);
    expect(response.body).not.toMatch(/type\s*=\s*["']?password/i);
  });

  it('[03 §6.2] is 302 to the ws api while one sees `main`, the page again after', async () => {
    const api = await startBootstrap({ config: always });
    const entry = { type: 'ws', drivers: ['main'], listen: { port: 9000 } };

    await api.change(reading({ ws: view(entry) }, 2));
    const redirect = await get(api);
    await api.change(reading({}, 3));
    const page = await get(api);

    expect(redirect.status).toBe(302);
    expect(header(redirect, 'location')).toBe('http://box.local:9000/');
    expectPage(page);
  });

  it('[03 §6.2] `always` redirects while in `config`, not for an api only in `instances`', async () => {
    const api = await startBootstrap({
      config: always,
      reading: reading({ ws: view() }),
      instances: [instance()],
    });

    const redirect = await get(api);
    await api.change(reading({}, 2));
    const page = await get(api);

    expect(redirect.status).toBe(302);
    expectPage(page);
  });

  it('[03 §7] an entry without `listen` redirects to the defaults of its schema', async () => {
    const api = await startBootstrap({ config: always, reading: reading({ ws: view() }) });

    const response = await get(api);

    expect(response.status).toBe(302);
    expect(header(response, 'location')).toBe('http://box.local:8401/');
  });
});

describe('`POST /setup`', () => {
  it('[03 §6.3] calls `apply` with the revision and the `ws` entry with `public` and `inspector`', async () => {
    const api = await startBootstrap({ reading: reading({}, 7) });

    await post(api, { host: '10.0.0.2', port: 9000, tls, publicUrl: 'https://byt3.t86.cz' });

    expect(api.applied.map((req) => req.method)).toEqual(['CALL']);
    expect(api.applied[0]?.payload).toStrictEqual({
      baseRevision: 7,
      apis: {
        set: {
          ws: {
            type: 'ws',
            drivers: ['*', 'main'],
            listen: { host: '10.0.0.2', port: 9000, tls },
            publicUrl: 'https://byt3.t86.cz',
            extensions: [{ use: 'public' }, { use: 'inspector' }],
          },
        },
      },
    });
  });

  it('[03 §6.3] members not sent are left out of the entry', async () => {
    const api = await startBootstrap();
    await api.change(reading({}, 4));

    await post(api, { port: 9000 });

    expect(api.applied[0]?.payload).toStrictEqual({
      baseRevision: 4,
      apis: {
        set: {
          ws: {
            type: 'ws',
            drivers: ['*', 'main'],
            listen: { port: 9000 },
            extensions: [{ use: 'public' }, { use: 'inspector' }],
          },
        },
      },
    });
  });

  it.each([
    [{ port: 9000 }, 'http://box.local:9000/'],
    [{ host: '10.0.0.2', port: 9000, tls }, 'https://10.0.0.2:9000/'],
    [{ port: 9000, publicUrl: 'https://byt3.t86.cz' }, 'https://byt3.t86.cz'],
  ])('[03 §6.3] %j is answered 201 with the url', async (body, url) => {
    const api = await startBootstrap();

    const response = await post(api, body);

    expect(response.status).toBe(201);
    expect(json(response)).toEqual({ url });
  });

  it('[03 §6.3] 409 `ws-exists` when a ws api sees `main`, without `apply`', async () => {
    const api = await startBootstrap({ config: always, reading: reading({ ws: view() }) });

    const response = await post(api, { port: 9000 });

    expect(response.status).toBe(409);
    expect(json(response)).toEqual({ error: 'ws-exists' });
    expect(api.applied).toEqual([]);
  });

  it('[03 §8] `always`: gone from `config`, still in `instances`: 409 `ws-exists`, no `apply`', async () => {
    const api = await startBootstrap({
      config: always,
      reading: reading({ ws: view() }),
      instances: [instance()],
    });
    await api.change(reading({}, 2));

    const response = await post(api, { port: 9000 });

    expect(response.status).toBe(409);
    expect(json(response)).toEqual({ error: 'ws-exists' });
    expect(api.applied).toEqual([]);
  });

  it.each(['conflict', 'busy'])(
    '[03 §8] when `apply` is `%s`: 409 with it, and `apply` is called once',
    async (kind) => {
      const { api, response } = await posted({
        error: { kind: 'domain-error', domainErrorKind: kind, detail: kind },
      });
      await api.settle();

      expect(response.status).toBe(409);
      expect(json(response)).toEqual({ error: kind });
      expect(api.applied).toHaveLength(1);
    },
  );

  it('[03 §6.3] the outcome `invalid` is 422 with the issues', async () => {
    const issues = [{ path: ['apis', 'ws', 'listen', 'port'], code: 'rule', message: 'taken' }];

    const { response } = await posted({ body: { outcome: 'invalid', issues } });

    expect(response.status).toBe(422);
    expect(json(response)).toEqual({ issues });
  });

  it.each([
    [409, { kind: 'domain-error', domainErrorKind: 'static-config', detail: 'static' }],
    [504, { kind: 'timeout', detail: 'late' }],
    [504, { kind: 'deadline-exceeded', detail: 'late' }],
  ] as const)('[29 §8] another error of the call is %i: %j', async (status, error) => {
    const { response } = await posted({ error });

    expect(response.status).toBe(status);
  });

  it('[29 §8] `internal-error` is 500 with a reference only; the log holds the detail', async () => {
    const { api, response } = await posted({
      error: { kind: 'internal-error', detail: 'secret-detail', info: 'secret-info' },
    });
    const log = JSON.stringify(api.ctx.log.entries, (_, value: unknown) =>
      value instanceof Error ? String(value) : value,
    );
    const sent: string[] = [];
    JSON.parse(response.body, (_, value: unknown) => {
      if (typeof value === 'string' && value !== 'internal-error') sent.push(value);
      return value;
    });

    expect(response.status).toBe(500);
    expect(response.body).not.toContain('secret');
    expect(log).toContain('secret-detail');
    // the reference: the one thing sent that the log names too
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toBe('');
    expect(log).toContain(sent[0]);
  });

  it('[03 §6.3] in `auto` the POST is answered before the listener closes', async () => {
    const api = await startBootstrap();
    let changed: Promise<void> | undefined;
    // The worst order: the new config arrives before the answer of `apply`.
    api.onApply(() => {
      changed = api.change(reading({ ws: view() }, 2));
      return { body: { outcome: 'applied', revision: 2, plan: { 'apis.ws': 'start' } } };
    });

    const response = await post(api, { port: 9000 });
    await changed;
    await api.settle();

    expect(response.status).toBe(201);
    const order = api.http.calls.map((call) => call.kind);
    expect(order).toContain('closed');
    expect(order.indexOf('answered')).toBeLessThan(order.indexOf('closed'));
    expect(api.http.listening).toEqual([]);
  });
});
