import { millis } from '@kapsle/module-sdk';
import { FakeClock } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { lineTransportContract, type LineTransportHarness } from './contract/index.js';
import { FakeLineTransport } from './fake-line-transport.js';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

async function opened() {
  const clock = new FakeClock();
  const line = new FakeLineTransport({ clock });
  const got: number[][] = [];
  line.onData((chunk) => got.push([...chunk]));
  await line.open();
  return { clock, line, got };
}

/** The fake as the contract's line, with the test as its far end. */
function harness(): LineTransportHarness {
  const clock = new FakeClock();
  const line = new FakeLineTransport({ clock });
  return {
    kind: 'serial',
    line,
    clock,
    send: (data) => {
      line.feed(data);
    },
    arrive: (data) => {
      line.feed(data);
      return Promise.resolve();
    },
    received: () => Promise.resolve(Buffer.concat(line.written.map((write) => write.bytes))),
    drop: () => {
      line.failOpen(Number.MAX_SAFE_INTEGER);
      line.drop();
      return Promise.resolve();
    },
    restore: () => {
      line.failOpen(0);
      line.restore();
      return Promise.resolve();
    },
    retry: () => {
      line.restore();
      return Promise.resolve();
    },
    close: () => line.close(),
  };
}

lineTransportContract(harness);

describe('FakeLineTransport', () => {
  it('[13 §7.1] feed() gives `onData` the bytes as given, split or glued', async () => {
    const { line, got } = await opened();

    line.feed(bytes(1));
    line.feed(bytes(2, 3, 4));

    expect(got).toEqual([[1], [2, 3, 4]]);
  });

  it('[13 §7.1] respond() answers one matching write, after `afterMs` on the clock', async () => {
    const { clock, line, got } = await opened();
    line.respond((w) => w[0] === 3, [bytes(7), bytes(8, 9)], 20);

    await line.write(bytes(3));
    await clock.advance(millis(19));
    expect(got).toEqual([]);
    await clock.advance(millis(1));
    expect(got).toEqual([[7], [8, 9]]);

    await line.write(bytes(3));
    await clock.advance(millis(100));
    expect(got).toEqual([[7], [8, 9]]);
  });

  it('[13 §7.1] a write that matches nothing gets no answer', async () => {
    const { clock, line, got } = await opened();
    line.respond((w) => w[0] === 3, bytes(7));

    await line.write(bytes(4));
    await clock.advance(millis(100));

    expect(got).toEqual([]);
  });

  it('[13 §7.1] drop() gives `reconnecting` and writes reject; restore() gives `open`', async () => {
    const { line } = await opened();

    line.drop();
    expect(line.health().state).toBe('reconnecting');
    await expect(line.write(bytes(1))).rejects.toThrow();

    line.restore();
    expect(line.health().state).toBe('open');
  });

  it('[13 §7.1] failOpen(n) fails open() and then each restore(), n times', async () => {
    const line = new FakeLineTransport({ clock: new FakeClock() });
    line.failOpen(2);

    await line.open();
    expect(line.health().state).toBe('reconnecting');
    line.restore();
    expect(line.health().state).toBe('reconnecting');
    line.restore();
    expect(line.health().state).toBe('open');
  });

  it('[13 §7.1] `consecutiveFailures` counts failed opens and drops, resets on `open`', async () => {
    const clock = new FakeClock();
    const line = new FakeLineTransport({ clock });
    line.failOpen(1);
    await line.open();
    expect(line.health().consecutiveFailures).toBe(1);
    await clock.advance(millis(5));
    line.restore();
    expect(line.health()).toEqual({ state: 'open', consecutiveFailures: 0, lastOpenAt: 5 });

    line.failOpen(1);
    line.drop();
    expect(line.health().consecutiveFailures).toBe(1);
    line.restore();
    expect(line.health().consecutiveFailures).toBe(2);
    line.restore();
    expect(line.health().consecutiveFailures).toBe(0);
  });

  it('[13 §7.1] `written` holds every write with the time of the clock', async () => {
    const { clock, line } = await opened();

    await line.write(bytes(1));
    await clock.advance(millis(30));
    await line.write(bytes(2));

    expect(line.written).toEqual([
      { bytes: bytes(1), at: 0 },
      { bytes: bytes(2), at: 30 },
    ]);
  });

  it('[13 §7.1] `flushed` holds every flush() with the time of the clock', async () => {
    const { clock, line } = await opened();

    await line.flush();
    await clock.advance(millis(30));
    await line.flush();

    expect(line.flushed).toEqual([0, 30]);
  });
});
