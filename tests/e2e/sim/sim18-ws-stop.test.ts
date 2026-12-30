import { connect } from 'node:net';

import { millis } from '@kapsle/module-sdk';
import { Bonjour } from 'bonjour-service';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { startListener, type ListenerSetup } from '../harness/ws.js';

const config = makeConfig({
  id: 'ws-stop',
  title: 'stop of a listener within the time limit of an api',
  description:
    'A hanging extension, a client that never completes the close, a hanging mDNS (02 §8, 33 §7)',
});

/** Within the 3 s of an api's `stop` (02 §8), with some margin. */
const LIMIT = millis(2500);

/** A text frame of a client; the mask of zeros leaves the payload as it is. */
function textFrame(msg: unknown): Buffer {
  const payload = Buffer.from(JSON.stringify(msg));
  // the short form of the length is enough for a hello
  return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length, 0, 0, 0, 0]), payload]);
}

/**
 * A WebSocket session over a bare TCP connection. It sends nothing after its hello, so it never
 * answers a close frame and never ends the connection.
 */
async function deafClient(port: number) {
  // without it, Node ends this side as soon as the server ends its own
  const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: true });
  let text = '';
  let cut = false;
  let check = (): void => undefined;
  socket.on('data', (chunk: Buffer) => {
    text += chunk.toString('utf8');
    check();
  });
  socket.on('error', () => undefined);
  socket.on('end', () => {
    cut = true;
  });
  socket.on('close', () => {
    cut = true;
  });
  /** Resolves once `part` has arrived. */
  const until = (part: string): Promise<void> =>
    new Promise((resolve) => {
      check = () => {
        if (text.includes(part)) resolve();
      };
      check();
    });

  socket.write(
    [
      'GET /ws HTTP/1.1',
      'Host: 127.0.0.1',
      'Connection: Upgrade',
      'Upgrade: websocket',
      'Sec-WebSocket-Version: 13',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      '',
      '',
    ].join('\r\n'),
  );
  await until('\r\n\r\n');
  socket.write(textFrame({ type: 'hello', v: 1 }));
  await until('"type":"hello"');
  return {
    get cut() {
      return cut;
    },
    destroy: () => socket.destroy(),
  };
}

/**
 * The goodbye and the socket close of `bonjour-service` never answer. Returns the two spies; the
 * sockets the library keeps open are closed after the test.
 */
function hangingMdns() {
  const advertisers = new Set<Bonjour>();
  // registered before the listener, so it runs after the listener's stop
  onTestFinished(() => {
    vi.restoreAllMocks();
    for (const advertiser of advertisers) advertiser.destroy();
  });
  return {
    goodbye: vi.spyOn(Bonjour.prototype, 'unpublishAll').mockImplementation(function (
      this: Bonjour,
    ) {
      advertisers.add(this);
    }),
    close: vi.spyOn(Bonjour.prototype, 'destroy').mockImplementation(() => undefined),
  };
}

/** A listener with an extension whose `stop()` never settles, and a client that never closes. */
async function hangingApi(setup: ListenerSetup = {}) {
  let release: (() => void) | undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stop = vi.fn(() => released);
  const api = await startListener({ ...setup, extensions: [{ stop }] });
  const client = await deafClient(api.port);
  // runs before the listener's stop, which would otherwise wait on the fake clock after a failure
  onTestFinished(async () => {
    release?.();
    client.destroy();
    await api.clock.advance(millis(10_000));
  });
  return { ...api, client };
}

/** `drain()` to its end; its own limit is 2 s (33 §2.1). */
async function drained(api: Awaited<ReturnType<typeof hangingApi>>): Promise<void> {
  const drain = api.drain();
  await api.clock.advance(millis(2000));
  await drain;
}

/** Calls `stop()` and expects it to resolve within {@link LIMIT} of the listener's clock. */
async function stopsInTime(api: Awaited<ReturnType<typeof hangingApi>>): Promise<void> {
  let done = false;
  void api.stop().then(() => {
    done = true;
  });
  await api.clock.advance(LIMIT);
  // no time of the clock is left; only the sockets have to close
  await expect.poll(() => done).toBe(true);
}

e2e(config, (test) => {
  test('[02 §8] a hanging extension and a client that never completes the close → stop() resolves within 2.5 s, the connection is cut', async () => {
    const api = await hangingApi();

    await stopsInTime(api);

    await expect.poll(() => api.client.cut).toBe(true);
  });

  test('[02 §8] the same after drain()', async () => {
    const api = await hangingApi();
    await drained(api);
    expect(api.client.cut).toBe(false);

    await stopsInTime(api);

    await expect.poll(() => api.client.cut).toBe(true);
  });

  test('[02 §8] the mDNS withdrawal hangs too, no drain → stop() resolves within 2.5 s', async () => {
    const mdns = hangingMdns();
    const api = await hangingApi({ mdns: true });

    await stopsInTime(api);

    expect(mdns.goodbye).toHaveBeenCalled();
    await expect.poll(() => api.client.cut).toBe(true);
  });

  test('[02 §8] the mDNS withdrawal hangs too, after drain() → stop() resolves within 2.5 s', async () => {
    const mdns = hangingMdns();
    const api = await hangingApi({ mdns: true });
    await drained(api);
    expect(mdns.goodbye).toHaveBeenCalled();

    await stopsInTime(api);

    await expect.poll(() => api.client.cut).toBe(true);
  });
});
