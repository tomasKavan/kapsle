import { readFileSync } from 'node:fs';

import { createKit, isModuleDescriptor } from '@kapsle/module-sdk';
import { ws, type WsKit } from '@kapsle/ws-kit';
import { describe, expect, it } from 'vitest';

import { wsPlugin } from './index.js';

const manifest: unknown = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

describe('the plugin of api-ws', () => {
  it('[33 §1] the manifest contributes the api `ws`', () => {
    expect(manifest).toHaveProperty(
      'kapsle.contributes',
      expect.arrayContaining([
        expect.objectContaining({ kind: 'api', id: 'ws', export: 'wsPlugin' }),
      ]),
    );
  });

  it('[33 §1] the plugin is a module with the config of 33 §10', async () => {
    const descriptor = await wsPlugin(
      createKit<WsKit>('api', { hostKits: { driver: {}, api: { ws } } }),
    );

    expect(isModuleDescriptor(descriptor)).toBe(true);
    const config = descriptor.config.codec.decode({});
    expect(descriptor.isConfigEqual(config, descriptor.config.codec.decode({}))).toBe(true);
    expect(descriptor.isConfigEqual(config, descriptor.config.codec.decode({ mdns: false }))).toBe(
      false,
    );
  });
});
