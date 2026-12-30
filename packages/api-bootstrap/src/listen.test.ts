import { driverId } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { wsSeesMain } from './listen.js';
import { instance, reading, startBootstrap, view } from './testing/start-bootstrap-fixtures.js';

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

  it('[03 §6.2] `auto` closes and opens when only `main:instances` changes', async () => {
    const api = await startBootstrap();
    expect(api.http.listening).toEqual(open);

    await api.changeInstances([instance()]);
    expect(api.http.listening).toEqual([]);

    await api.changeInstances([]);
    expect(api.http.listening).toEqual(open);
  });

  it('[03 §6.2] `auto` ends up closed when only `instances` has the ws api at the start', async () => {
    const api = await startBootstrap({ instances: [instance()] });

    expect(api.http.listening).toEqual([]);
  });

  it('[03 §8] `auto`: gone from `config`, still in `instances`: closed until gone from both', async () => {
    const api = await startBootstrap({
      reading: reading({ ws: view() }),
      instances: [instance()],
    });

    await api.change(reading({}, 2));
    expect(api.http.listening).toEqual([]);

    await api.changeInstances([]);
    expect(api.http.listening).toEqual(open);
  });
});

describe('`wsSeesMain`', () => {
  it.each([
    ['an active dynamic one', view()],
    ['a left-out one', view(undefined, { state: 'left-out' })],
    ['a static one', view(undefined, { source: 'static' })],
    ['one that names only `main`', view({ type: 'ws', drivers: ['main'] })],
  ])('[03 §6.2] counts a `ws` entry that names `main`: %s', (_, entry) => {
    expect(wsSeesMain(reading({ panel: entry }), [])).toBe(true);
  });

  it.each([
    ["`'*'` alone", view({ type: 'ws', drivers: ['*'] })],
    ['no `drivers`', view({ type: 'ws' })],
    ['an api of another type', view({ type: 'home-api', drivers: ['*', 'main'] })],
  ])('[03 §6.2] does not count %s', (_, entry) => {
    expect(wsSeesMain(reading({ ws: entry }), [])).toBe(false);
  });

  it('[03 §6.2] counts one among others', () => {
    const apis = { home: view({ type: 'home-api', drivers: ['main'] }), ws: view() };

    expect(wsSeesMain(reading(apis), [])).toBe(true);
    expect(wsSeesMain(reading(), [])).toBe(false);
  });

  it.each(['not-started', 'running', 'stopping', 'stopped', 'failed'] as const)(
    '[03 §6.2] counts a `ws` api in `instances` that links `main`, none in `config`: %s',
    (state) => {
      expect(wsSeesMain(reading(), [instance({ state })])).toBe(true);
    },
  );

  it('[03 §6.2] counts a `ws` instance among others, with `main` among its links', () => {
    const instances = [
      instance({ key: 'apis.home', id: 'home', type: 'home-api' }),
      instance({ links: [driverId('plc'), driverId('main')] }),
    ];

    expect(wsSeesMain(reading(), instances)).toBe(true);
  });

  it.each([
    ['does not link `main`', instance({ links: [driverId('plc')] })],
    ['has no links', instance({ links: [] })],
    ['is of another type', instance({ type: 'home-api' })],
    ['is a driver', instance({ key: 'drivers.ws', kind: 'driver' })],
  ])('[03 §6.2] does not count an instance that %s', (_, info) => {
    expect(wsSeesMain(reading(), [info])).toBe(false);
  });
});
