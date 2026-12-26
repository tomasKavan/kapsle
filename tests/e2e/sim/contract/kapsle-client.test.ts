/** `kapsleClientContract` against `createClient` + `api-ws` + a `FixtureDriver` (33 §13.1). */
import { connect, createServer, type Socket } from 'node:net';

import { createClient, type ClientState, type KapsleClient } from '@kapsle/client';
import { kapsleClientContract, type KapsleClientHarness } from '@kapsle/client/testing/contract';
import { createKit, tail } from '@kapsle/module-sdk';
import { expect, onTestFinished } from 'vitest';

import { createE2eContext } from '../../harness/context.js';
import { startWsApi } from '../../harness/ws-api.js';
import { runtimeDir, startDriver } from '../../harness/ws-driver.js';
import { freePort } from '../../harness/ws.js';

const { device, channel, Values } = createKit('device');
const pair = device('fixture.pair', {
  a: channel(Values.bool(), { subscribe: true }),
  b: channel(Values.bool(), { subscribe: true }),
});

/** A TCP hop in front of the api, so a test can lose the connection and give it back. */
async function hop(target: number) {
  const sockets = new Set<Socket>();
  let down = false;
  const track = (socket: Socket): void => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.once('close', () => sockets.delete(socket));
  };
  const server = createServer((near) => {
    track(near);
    if (down) {
      near.destroy();
      return;
    }
    const far = connect(target, '127.0.0.1');
    track(far);
    near.pipe(far).pipe(near);
    near.once('close', () => far.destroy());
    far.once('close', () => near.destroy());
  });
  const port = await freePort();
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const cut = (): void => {
    for (const socket of sockets) socket.destroy();
  };
  onTestFinished(async () => {
    cut();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    port,
    drop(): void {
      down = true;
      cut();
    },
    restore(): void {
      down = false;
    },
  };
}

/** Resolves once `is` holds for the state of `client`. */
function inState(client: KapsleClient, is: (state: ClientState) => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (is(client.state)) {
      resolve();
      return;
    }
    const off = client.onState((state) => {
      if (!is(state)) return;
      off();
      resolve();
    });
  });
}

async function harness(): Promise<KapsleClientHarness> {
  const ctx = await createE2eContext();
  // registered first, so it runs last
  onTestFinished(() => ctx.dispose());
  const dir = await runtimeDir(ctx);
  let change: ((field: 'a' | 'b', value: boolean) => void) | undefined;
  await startDriver(dir, undefined, (driver) => {
    const dev = driver.bind(tail('dev'), pair, { a: false, b: false });
    change = (field, value) => {
      dev.set(field, value);
    };
  });
  const port = await freePort();
  await startWsApi({ runtimeDir: dir, config: { listen: { host: '127.0.0.1', port } } });
  const between = await hop(port);
  const client = createClient({
    url: `ws://127.0.0.1:${String(between.port)}/ws`,
    reconnect: { minMs: 10, maxMs: 50 },
  });
  onTestFinished(() => {
    client.close();
  });
  await inState(client, (state) => state === 'open');
  const addresses = ['d1:dev.a', 'd1:dev.b'] as const;
  // `not-ready` until the api has read the driver's introspection
  await expect.poll(() => client.get(addresses[0]).catch(() => undefined)).toBe(false);

  return {
    client,
    addresses,
    device: 'd1:dev',
    pattern: 'd1:dev.*',
    failing: 'd1:nothing',
    change: async (address, value) => {
      change?.(address === addresses[0] ? 'a' : 'b', value === true);
      // while connected, the api has the change once it answers with it
      if (client.state === 'open') await expect.poll(() => client.get(address)).toBe(value);
    },
    drop: async () => {
      between.drop();
      await inState(client, (state) => state !== 'open');
    },
    restore: async () => {
      between.restore();
      await inState(client, (state) => state === 'open');
    },
  };
}

kapsleClientContract(harness);
