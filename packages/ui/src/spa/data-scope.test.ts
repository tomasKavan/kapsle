import { ClientError, type Value } from '@kapsle/client';
import { FakeKapsleClient } from '@kapsle/client/testing';
import { describe, expect, it } from 'vitest';

import { createDataScope, type DataOwner } from './data-scope.js';

const ROOF: DataOwner = { kind: 'app', appId: 'acme.solar-board', instance: 'roof' };
const RANGE = '$ext.inspector.user.app.acme.solar-board.roof.range';

describe('createDataScope', () => {
  // which apps have an `instance` here is in host.test.ts
  it.each<[string, DataOwner, string]>([
    ['a fixed or single app', { kind: 'app', appId: 'logs' }, 'app.logs.'],
    ['an instance of a multi app', ROOF, 'app.acme.solar-board.roof.'],
    [
      'a driver view',
      { kind: 'driver', pluginId: 'acme.dali-view', driverId: 'dali1' },
      'driver.acme.dali-view.dali1.',
    ],
    [
      'a config or an extension',
      { kind: 'plugin', pluginId: 'acme.auth-form' },
      'plugin.acme.auth-form.',
    ],
  ])('[34-02-03 §12] %s writes only under its prefix', async (_name, owner, prefix) => {
    const client = new FakeKapsleClient();
    client.answer(`$ext.inspector.user.${prefix}range`, 'set', (value) => value);

    await createDataScope(client, 'user', owner).set('range', '7d');

    expect(client.requests).toEqual([
      { op: 'set', address: `$ext.inspector.user.${prefix}range`, payload: '7d' },
    ]);
  });

  it.each(['user', 'shared'] as const)(
    '[34-02-03 §12] %s data has its own address, for every method',
    async (scope) => {
      const client = new FakeKapsleClient();
      const address = `$ext.inspector.${scope}.app.acme.solar-board.roof.range`;
      client.answer(address, 'get', '7d');
      client.answer(address, 'set', (value) => value);
      client.answer(`$ext.inspector.${scope}`, 'get', []);
      const data = createDataScope(client, scope, ROOF);

      await data.get('range');
      await data.set('range', '1d');
      await data.remove('range');
      await data.list();

      expect(client.requests.map(({ op, address: at }) => [op, at])).toEqual([
        ['get', address],
        ['set', address],
        ['set', address],
        ['get', `$ext.inspector.${scope}`],
      ]);
    },
  );

  it('[34-02-03 §12] `get` of a missing key is `undefined`', async () => {
    const client = new FakeKapsleClient();
    client.answer(RANGE, 'get', null);

    await expect(createDataScope(client, 'user', ROOF).get('range')).resolves.toBeUndefined();
  });

  it.each<[string, Value]>([
    ['false', false],
    ['0', 0],
    ['an empty text', ''],
    ['an object with a null', { from: null }],
  ])('[34-02-03 §12] `get` gives a stored value as it is: %s', async (_name, value) => {
    const client = new FakeKapsleClient();
    client.answer(RANGE, 'get', value);

    await expect(createDataScope(client, 'user', ROOF).get('range')).resolves.toEqual(value);
  });

  it('[34-02-03 §12] `remove` sends `null`', async () => {
    const client = new FakeKapsleClient();
    client.answer(RANGE, 'set', null);

    await createDataScope(client, 'user', ROOF).remove('range');

    expect(client.requests).toEqual([{ op: 'set', address: RANGE, payload: null }]);
  });

  const STORED = [
    'menu',
    'app.logs.level',
    'app.acme.solar-board.roof.range',
    'app.acme.solar-board.roof.view.zoom',
    'app.acme.solar-board.roof2.range',
    'plugin.acme.solar-board.roof.range',
  ];

  it('[34-02-03 §12] `list` gives only its own keys, without the prefix', async () => {
    const client = new FakeKapsleClient();
    client.answer('$ext.inspector.user', 'get', STORED);

    await expect(createDataScope(client, 'user', ROOF).list()).resolves.toEqual([
      'range',
      'view.zoom',
    ]);
  });

  it('[34-02-03 §10] `list(prefix)` gives the own keys that start with it', async () => {
    const client = new FakeKapsleClient();
    client.answer('$ext.inspector.user', 'get', STORED);

    await expect(createDataScope(client, 'user', ROOF).list('view.')).resolves.toEqual([
      'view.zoom',
    ]);
  });

  it('[34 §5] a refused write rejects with the error of the server', async () => {
    const client = new FakeKapsleClient();
    const error = new ClientError({ kind: 'inspector', code: 'limit-exceeded' });
    client.answer(RANGE, 'set', error);
    const data = createDataScope(client, 'user', ROOF);

    await expect(data.set('range', '7d')).rejects.toBe(error);
    await expect(data.remove('range')).rejects.toBe(error);
  });

  it('[34 §5] a refused read rejects with the error of the server', async () => {
    const client = new FakeKapsleClient();
    const error = new ClientError({ kind: 'inspector', code: 'no-user' });
    client.answer(RANGE, 'get', error);
    client.answer('$ext.inspector.user', 'get', error);
    const data = createDataScope(client, 'user', ROOF);

    await expect(data.get('range')).rejects.toBe(error);
    await expect(data.list()).rejects.toBe(error);
  });
});
