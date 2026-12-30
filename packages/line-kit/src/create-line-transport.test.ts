import { millis } from '@kapsle/module-sdk';
import { FakeClock, FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { createLineTransport } from './create-line-transport.js';

// A peer that never answers: the socket connects to nothing and reports nothing.
const net = vi.hoisted((): { sockets: { destroyed: boolean }[] } => ({ sockets: [] }));

vi.mock('node:net', async () => {
  const { Duplex } = await import('node:stream');
  class Socket extends Duplex {
    constructor() {
      super();
      net.sockets.push(this);
    }
    connect(): this {
      return this;
    }
    setNoDelay(): this {
      return this;
    }
    setKeepAlive(): this {
      return this;
    }
    setTimeout(): this {
      return this;
    }
    override _read(): void {}
  }
  const connect = (): Socket => new Socket();
  const module = { Socket, connect, createConnection: connect };
  return { ...module, default: module };
});

describe('createLineTransport attempts', () => {
  it('[13 §5] an attempt not succeeded after 5 s has failed, and open() resolves', async () => {
    const clock = new FakeClock();
    const line = createLineTransport(
      { kind: 'tcp', host: '192.0.2.1', port: 502 },
      { clock, log: new FakeLogger() },
    );
    let over = false;
    const open = line.open().then(() => {
      over = true;
    });

    await clock.advance(millis(4999));
    expect(over).toBe(false);
    expect(line.health().consecutiveFailures).toBe(0);
    await clock.advance(millis(1));

    expect(over).toBe(true);
    await open;
    expect(line.health()).toEqual({
      state: 'reconnecting',
      consecutiveFailures: 1,
      lastOpenAt: null,
    });
    expect(net.sockets[0]?.destroyed).toBe(true);
    await line.close();
  });
});
