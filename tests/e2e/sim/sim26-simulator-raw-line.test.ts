import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RawLine } from '@kapsle/simulator';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { startSimulatedRawLine } from '../harness/platform-sim.js';
import { openRaw, type RawClient } from '../harness/raw-client.js';

const config = makeConfig({
  id: 'simulator-raw-line',
  title: 'simulated raw line',
  description:
    'startRawLine on `tcp` and `serial`, seen by a client of its bytes (simulator/01 §6)',
});

const bytes = (text: string): Buffer => Buffer.from(text, 'ascii');

/**
 * Opens a client that has already been heard: 01 §6 does not say what `send` does before a client
 * is there, so no test sends before the line has received something from it.
 */
async function connect(line: RawLine, hello = bytes('hello')): Promise<RawClient> {
  const client = await openRaw(line.endpoint);
  client.write(hello);
  await expect.poll(() => Buffer.from(line.received).subarray(-hello.length)).toEqual(hello);
  return client;
}

e2e(config, (test) => {
  for (const transport of ['tcp', 'serial'] as const) {
    const start = () => startSimulatedRawLine({ transport });

    test(`[01 §6] the endpoint is a ${transport} one, and a client opens it`, async () => {
      const line = await start();

      if (line.endpoint.kind === 'tcp') {
        expect(line.endpoint.host).toBe('127.0.0.1');
        expect(line.endpoint.port).toBeGreaterThan(0);
      } else {
        expect(line.endpoint.path).not.toBe('');
      }
      expect(line.endpoint.kind).toBe(transport);
      await openRaw(line.endpoint);
    });

    test(`[01 §6] what \`send\` sends reaches the client, over ${transport}`, async () => {
      const line = await start();
      const client = await connect(line);

      line.send(bytes('first,'));
      line.send(bytes('second'));

      await expect.poll(() => client.unread).toEqual(bytes('first,second'));
    });

    test(`[01 §6] \`received\` holds every write of the client in order, over ${transport}`, async () => {
      const line = await start();
      const client = await openRaw(line.endpoint);

      client.write(bytes('one,'));
      await expect.poll(() => Buffer.from(line.received)).toEqual(bytes('one,'));
      client.write(bytes('two,'));
      client.write(bytes('three'));

      await expect.poll(() => Buffer.from(line.received)).toEqual(bytes('one,two,three'));
    });

    test(`[01 §6] all 256 byte values pass unchanged both ways, over ${transport}`, async () => {
      const line = await start();
      const client = await connect(line);
      const all = Buffer.from(Array.from({ length: 256 }, (_, value) => value));
      const written = Buffer.concat([bytes('hello'), all]);

      client.write(all);
      await expect.poll(() => Buffer.from(line.received)).toEqual(written);
      // An echo of what the client wrote would arrive ahead of these bytes.
      line.send(all);
      await expect.poll(() => client.unread).toEqual(all);
      // And an echo of what was sent would be in `received` ahead of this one.
      client.write(bytes('end'));
      await expect
        .poll(() => Buffer.from(line.received))
        .toEqual(Buffer.concat([written, bytes('end')]));
    });

    test(`[01 §6] \`drop()\` takes the line and opening it fails, over ${transport}`, async () => {
      const line = await start();
      const client = await connect(line);

      await line.drop();

      await expect(openRaw(line.endpoint)).rejects.toThrow();
      await client.closed;
    });

    test(`[01 §6] \`restore()\` brings the line back at the same endpoint, over ${transport}`, async () => {
      const line = await start();
      const endpoint = { ...line.endpoint };
      const first = await connect(line);
      await line.drop();
      await first.closed;

      await line.restore();

      expect(line.endpoint).toEqual(endpoint);
      const second = await connect(line, bytes('again'));
      line.send(bytes('back'));
      await expect.poll(() => second.unread).toEqual(bytes('back'));
    });

    test(`[01 §6] \`received\` keeps what came before a drop, over ${transport}`, async () => {
      const line = await start();
      const first = await connect(line, bytes('before,'));

      await line.drop();
      await first.closed;
      expect(Buffer.from(line.received)).toEqual(bytes('before,'));
      await line.restore();
      await connect(line, bytes('after'));

      expect(Buffer.from(line.received)).toEqual(bytes('before,after'));
    });

    test(`[01 §6] \`close()\` takes the line down for good, over ${transport}`, async () => {
      const line = await start();
      const client = await connect(line);

      await line.close();

      await client.closed;
      await expect(openRaw(line.endpoint)).rejects.toThrow();
    });

    test(`[01 §6] \`close()\` of a dropped line resolves, over ${transport}`, async () => {
      const line = await start();
      await connect(line);
      await line.drop();

      await line.close();

      await expect(openRaw(line.endpoint)).rejects.toThrow();
    });
  }

  test('[01 §2] without `socat`, `startRawLine` fails with an error that names it', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'kapsle-no-socat-'));
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      await rm(empty, { recursive: true, force: true });
    });
    vi.stubEnv('PATH', empty);

    await expect(startSimulatedRawLine({ transport: 'serial' })).rejects.toThrow(/socat/);
  });
});
