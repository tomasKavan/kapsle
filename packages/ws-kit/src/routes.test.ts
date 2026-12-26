import { apiId, millis } from '@kapsle/module-sdk';
import { FakeClock, FakeLogger, FakeMessaging } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { createWsListener } from './create-ws-listener.js';
import type { HostedExtension } from './hosted-extension.js';
import type { HttpRoute } from './http-route.js';
import { createRoutes } from './routes.js';

function route(path: string, method: HttpRoute['method'] = 'GET'): HttpRoute {
  return { method, path, handle: () => Promise.resolve(new Response()) };
}

function extension(id: string, ...routes: readonly HttpRoute[]): HostedExtension {
  return { id, extension: { httpRoutes: () => routes } };
}

/** `extensions` must fail; `fine` must not, so a failure is the conflict's and nothing else's. */
function expectConflict(
  extensions: readonly HostedExtension[],
  fine: readonly HostedExtension[],
): void {
  expect(() => createRoutes(fine)).not.toThrow();
  expect(() => createRoutes(extensions)).toThrow();
}

describe('routes', () => {
  it.each([
    ['GET', '/auth/login'],
    ['POST', '/auth/login'],
    ['GET', '/ui/*'],
  ] as const)('[33 §13] %s %s twice in one extension fails', (method, path) => {
    expectConflict(
      [extension('a', route(path, method), route(path, method))],
      [extension('a', route(path, method))],
    );
  });

  it.each([
    ['GET', '/ws'],
    ['POST', '/ws'],
    ['GET', '/upload'],
    ['POST', '/upload'],
    ['GET', '/health'],
    ['POST', '/health'],
    ['GET', '/*'],
    ['GET', '/w*'],
    ['POST', '/up*'],
    ['GET', '/health*'],
  ] as const)("[33 §13] %s %s overlaps ws-kit's and fails", (method, path) => {
    expectConflict([extension('a', route(path, method))], [extension('a', route('/x', method))]);
  });

  it("[33 §13] paths beside ws-kit's start", () => {
    const paths = ['/', '/wsx', '/ws/*', '/health/live', '/uploads', '/ui/*'];

    expect(() => createRoutes([extension('a', ...paths.map((p) => route(p)))])).not.toThrow();
  });

  it.each([
    ['/auth/login', '/auth/login'],
    ['/auth/*', '/auth/login'],
    ['/auth/login', '/auth/*'],
    ['/auth/*', '/auth/'],
    ['/ui/*', '/ui/a/*'],
    ['/ui/a*', '/ui/*'],
  ])('[33 §13] %s and %s of two extensions overlap and fail', (first, second) => {
    expectConflict(
      [extension('a', route(first)), extension('b', route(second, 'POST'))],
      [extension('a', route(first)), extension('b', route('/other', 'POST'))],
    );
  });

  it('[33 §13] paths of two extensions that do not overlap start', () => {
    expect(() =>
      createRoutes([
        extension('a', route('/auth/*'), route('/ui')),
        extension('b', route('/authx'), route('/ui/*')),
      ]),
    ).not.toThrow();
  });

  it('[33 §8] GET and POST on one path, and `/ui/*` beside `/ui/plugins.json`, start', () => {
    const page = route('/auth/login');
    const submit = route('/auth/login', 'POST');
    const rest = route('/ui/*');
    const list = route('/ui/plugins.json');

    const routes = createRoutes([extension('a', page, submit, rest, list)]);

    expect(routes.match('GET', '/auth/login')).toBe(page);
    expect(routes.match('POST', '/auth/login')).toBe(submit);
    expect(routes.match('GET', '/ui/plugins.json')).toBe(list);
    expect(routes.match('GET', '/ui/app.js')).toBe(rest);
  });

  it('[33 §13] a conflict fails the listener before it opens anything', () => {
    const build = (extensions: readonly HostedExtension[]) =>
      createWsListener({
        apiId: apiId('ws'),
        kapsleVersion: '1.2.3',
        messaging: new FakeMessaging(new FakeClock()),
        extensions,
        clock: new FakeClock(millis(0)),
        log: new FakeLogger(),
        listen: { host: '127.0.0.1', port: 0 },
      });

    expect(() => build([extension('a', route('/x'))])).not.toThrow();
    expect(() => build([extension('a', route('/health'))])).toThrow();
  });
});
