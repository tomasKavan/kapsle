import { describe, expect, it } from 'vitest';

import { wsSeesMain } from './listen.js';
import { reading, startBootstrap, view } from './testing/start-bootstrap-fixtures.js';

const open = [{ host: '0.0.0.0', port: 8088 }];

describe('when the `bootstrap` api listens', () => {
  it('[03 §8] `auto` closes when a ws api sees `main`, and opens when it is gone', async () => {
    const api = await startBootstrap();
    expect(api.http.listening).toEqual(open);

    await api.change(reading({ ws: view() }, 2));
    expect(api.http.listening).toEqual([]);

    await api.change(reading({}, 3));
    expect(api.http.listening).toEqual(open);
  });

  it('[03 §8] `auto` ends up closed when a ws api sees `main` at the start', async () => {
    const api = await startBootstrap({ reading: reading({ ws: view() }) });

    expect(api.http.listening).toEqual([]);
  });

  it('[03 §8] `always` stays open while ws apis come and go', async () => {
    const api = await startBootstrap({
      config: { enabled: 'always', listen: {} },
      reading: reading({ ws: view() }),
    });
    expect(api.http.listening).toEqual(open);

    await api.change(reading({}, 2));
    await api.change(reading({ ws: view() }, 3));

    expect(api.http.listening).toEqual(open);
    expect(api.http.calls.filter((call) => call.kind === 'close')).toEqual([]);
  });
});

describe('`wsSeesMain`', () => {
  it.each([
    ['an active dynamic one', view()],
    ['a left-out one', view(undefined, { state: 'left-out' })],
    ['a static one', view(undefined, { source: 'static' })],
    ['one that names only `main`', view({ type: 'ws', drivers: ['main'] })],
  ])('[03 §6.2] counts a `ws` entry that names `main`: %s', (_, entry) => {
    expect(wsSeesMain(reading({ panel: entry }))).toBe(true);
  });

  it.each([
    ["`'*'` alone", view({ type: 'ws', drivers: ['*'] })],
    ['no `drivers`', view({ type: 'ws' })],
    ['an api of another type', view({ type: 'home-api', drivers: ['*', 'main'] })],
  ])('[03 §6.2] does not count %s', (_, entry) => {
    expect(wsSeesMain(reading({ ws: entry }))).toBe(false);
  });

  it('[03 §6.2] counts one among others', () => {
    const apis = { home: view({ type: 'home-api', drivers: ['main'] }), ws: view() };

    expect(wsSeesMain(reading(apis))).toBe(true);
    expect(wsSeesMain(reading())).toBe(false);
  });
});
