import { apiId, createKit, SystemClock } from '@kapsle/module-sdk';
import { FakeLogger, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { createExtensionContexts, type ExtensionContext } from '@kapsle/ws-kit';
import { expect } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { openSession } from '../harness/ws.js';
import { runtimeDir, startApi, startDriver } from '../harness/ws-driver.js';
import { frames } from '../harness/ws-frames.js';

const config = makeConfig({
  id: 'ws-extension',
  title: 'an address of a WebSocket extension',
  description: 'Listener with a fixture extension that has a context (33 §7, §13)',
});

const AT = '$ext.fixture.state';
const { Values } = createKit('device');

e2e(config, (test) => {
  test('[33 §13] SUBSCRIBE on an extension address → a read, then a published value', async ({
    ctx,
  }) => {
    const dir = await runtimeDir(ctx);
    await startDriver(dir);
    let context: ExtensionContext | undefined;
    const { port } = await startApi(dir, {
      hosted: (messaging) => {
        const contexts = createExtensionContexts({
          apiId: apiId('ws'),
          publicUrl: 'http://127.0.0.1:8401',
          extensions: ['fixture'],
          messaging,
          plugins: new FakePluginRegistry(),
          clock: new SystemClock(),
          log: new FakeLogger(),
        });
        const fixture = contexts.create(
          'fixture',
          {
            meta: { label: { en: 'Fixture' } },
            config: Values.struct({}),
            create: (made) => {
              context = made;
              return {
                apiAddresses: [{ pattern: AT, methods: ['SUBSCRIBE'] }],
                onApiRequest: () => Promise.resolve('read'),
              };
            },
          },
          {},
        );
        return { extensions: [fixture], contexts };
      },
    });
    const session = frames(await openSession(port));

    await expect(session.ask('SUBSCRIBE', AT)).resolves.toMatchObject([{ ok: true }]);
    await expect(session.next()).resolves.toEqual({ address: AT, value: 'read' });
    context?.publish(AT, 'published');

    await expect(session.next()).resolves.toMatchObject({ address: AT, value: 'published' });
  });
});
