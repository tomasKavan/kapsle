import { readFileSync } from 'node:fs';

import { isModuleDescriptor } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { bootstrapPlugin } from './index.js';
import {
  apiKit,
  makeBootstrap,
  reading,
  startBootstrap,
} from './testing/start-bootstrap-fixtures.js';

const manifest: unknown = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

const listen = { host: '127.0.0.1', port: 9100 };

describe('the plugin of api-bootstrap', () => {
  it('[03 §6.1] the manifest contributes the api `bootstrap`', () => {
    expect(manifest).toHaveProperty(
      'kapsle.contributes',
      expect.arrayContaining([
        expect.objectContaining({ kind: 'api', id: 'bootstrap', export: 'bootstrapPlugin' }),
      ]),
    );
  });

  it('[03 §6.1] the plugin is a module with that config', async () => {
    const descriptor = await bootstrapPlugin(apiKit());

    expect(isModuleDescriptor(descriptor)).toBe(true);
    const wire = { enabled: 'auto', listen: {} };
    const config = descriptor.config.codec.decode(wire);
    expect(descriptor.isConfigEqual(config, descriptor.config.codec.decode(wire))).toBe(true);
    const other = descriptor.config.codec.decode({ ...wire, enabled: 'always' });
    expect(descriptor.isConfigEqual(config, other)).toBe(false);
  });
});

describe('the lifecycle of the `bootstrap` api', () => {
  it('[29 §3] `configure` does not listen, `start` does on `listen`', async () => {
    const api = await makeBootstrap({ config: { enabled: 'auto', listen } });
    expect(api.http.listening).toEqual([]);

    await api.instance.start();
    await api.settle();

    expect(api.http.listening).toEqual([listen]);
  });

  it('[29 §3] `drain` closes the listener, and `stop` leaves it closed', async () => {
    const api = await startBootstrap();

    await api.instance.drain();
    expect(api.http.listening).toEqual([]);
    await api.instance.stop();
    await api.change(reading({}, 2));

    expect(api.http.listening).toEqual([]);
  });

  it('[29 §3] `stop` closes a listener that was not drained', async () => {
    const api = await startBootstrap();

    await api.instance.stop();

    expect(api.http.listening).toEqual([]);
  });

  it.each(['auto', 'always'])(
    '[29 §3] with `%s` a bind error rejects `start` and names the port',
    async (enabled) => {
      const api = await makeBootstrap({ config: { enabled, listen } });
      api.http.failListen(new Error('listen EADDRINUSE: address already in use 127.0.0.1:9100'));

      await expect(api.instance.start()).rejects.toThrow('9100');
    },
  );
});
