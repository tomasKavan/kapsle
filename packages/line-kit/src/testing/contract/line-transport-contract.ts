import { millis, type Clock } from '@kapsle/module-sdk';
import type { FakeClock } from '@kapsle/module-sdk/testing';
import { describe, expect, it, onTestFinished, vi, type TestContext } from 'vitest';

import type { LineTransport } from '../../line-transport.js';

/** A line and its far end. */
export interface LineTransportHarness {
  readonly kind: 'serial' | 'tcp';
  /** Not opened yet. */
  readonly line: LineTransport;
  /** The clock of the line. */
  readonly clock: Clock & Pick<FakeClock, 'advance'>;
  /** The far end sends. */
  send(bytes: Uint8Array): void;
  /**
   * The far end sends; resolves once the bytes are at the line's end. A serial harness resolves
   * without a turn of the event loop after they got there, so the line may still hold them.
   */
  arrive(bytes: Uint8Array): Promise<void>;
  /** Resolves with everything the far end has got, once it is at least `count` bytes. */
  received(count: number): Promise<Uint8Array>;
  /** The far end goes, also before `open()`; resolves once an open line knows. */
  drop(): Promise<void>;
  /** The far end comes back; resolves once a line that still retries is `open`. */
  restore(): Promise<void>;
  /** While the far end is gone: resolves once one more attempt has failed. */
  retry(): Promise<void>;
  /** Ends the line and the far end. */
  close(): Promise<void>;
}

const HELLO = Buffer.from('hello');
const EVERY_BYTE = Buffer.from(Array.from({ length: 256 }, (_, value) => value));

/** Collects what `onData` gives, joined: a line has no message boundaries (13 §2). */
function collect(line: LineTransport): () => Buffer {
  let got = Buffer.alloc(0);
  line.onData((bytes) => {
    got = Buffer.concat([got, bytes]);
  });
  return () => got;
}

/** Writes `HELLO` and waits for it, so the far end knows the line before it sends. */
async function greet(h: LineTransportHarness): Promise<void> {
  const before = (await h.received(0)).length;
  await h.line.write(HELLO);
  await h.received(before + HELLO.length);
}

/**
 * What every `LineTransport` promises (13 §7.1).
 *
 * @param make a new harness for each case
 */
export function lineTransportContract(
  make: () => LineTransportHarness | Promise<LineTransportHarness>,
): void {
  async function setup(): Promise<LineTransportHarness> {
    const h = await make();
    onTestFinished(() => h.close());
    return h;
  }

  async function opened(): Promise<{ h: LineTransportHarness; got: () => Buffer }> {
    const h = await setup();
    const got = collect(h.line);
    await h.line.open();
    await greet(h);
    return { h, got };
  }

  async function serialOnly(ctx: TestContext): Promise<{
    h: LineTransportHarness;
    got: () => Buffer;
  }> {
    const world = await opened();
    ctx.skip(world.h.kind !== 'serial', '13 §2: `flush()` on tcp discards nothing');
    return world;
  }

  describe('[13 §7.1] lineTransportContract', () => {
    it('[13 §7] written bytes arrive unchanged', async () => {
      const { h } = await opened();

      await h.line.write(EVERY_BYTE);

      const want = Buffer.concat([HELLO, EVERY_BYTE]);
      expect(Buffer.from(await h.received(want.length))).toEqual(want);
    });

    it('[13 §7] bytes the far end sends reach `onData` unchanged', async () => {
      const { h, got } = await opened();

      h.send(EVERY_BYTE);

      await vi.waitFor(() => {
        expect(got()).toEqual(EVERY_BYTE);
      });
    });

    it('[13 §7] several writes arrive as the same bytes, nothing added', async () => {
      const { h } = await opened();
      const writes = [[0x01], [0x03, 0x00], [0x0d, 0x0a], [0x00, 0x17]].map((b) => Buffer.from(b));

      for (const bytes of writes) await h.line.write(bytes);
      await h.line.write(HELLO);

      const want = Buffer.concat([HELLO, ...writes, HELLO]);
      expect(Buffer.from(await h.received(want.length))).toEqual(want);
    });

    it('[13 §2] health() before open() is `unknown`', async () => {
      const h = await setup();

      expect(h.line.health()).toEqual({
        state: 'unknown',
        consecutiveFailures: 0,
        lastOpenAt: null,
      });
    });

    it('[13 §2] open() gives `open`, and `lastOpenAt` is on the clock', async () => {
      const h = await setup();
      await h.clock.advance(millis(1234));

      await h.line.open();

      expect(h.line.health()).toEqual({
        state: 'open',
        consecutiveFailures: 0,
        lastOpenAt: 1234,
      });
    });

    it('[13 §2] close() gives `closed`', async () => {
      const { h } = await opened();

      await h.line.close();

      expect(h.line.health().state).toBe('closed');
    });

    it('[13 §2] write and flush reject before open()', async () => {
      const h = await setup();

      await expect(h.line.write(HELLO)).rejects.toThrow();
      await expect(h.line.flush()).rejects.toThrow();
    });

    it('[13 §2] write and flush reject while reconnecting', async () => {
      const { h } = await opened();

      await h.drop();

      await expect(h.line.write(HELLO)).rejects.toThrow();
      await expect(h.line.flush()).rejects.toThrow();
    });

    it('[13 §2] write and flush reject after close()', async () => {
      const { h } = await opened();

      await h.line.close();

      await expect(h.line.write(HELLO)).rejects.toThrow();
      await expect(h.line.flush()).rejects.toThrow();
    });

    it('[13 §7] a failed first attempt: open() resolves, `reconnecting`, 1 failure', async () => {
      const h = await setup();
      await h.drop();

      await h.line.open();

      expect(h.line.health()).toEqual({
        state: 'reconnecting',
        consecutiveFailures: 1,
        lastOpenAt: null,
      });
    });

    it('[13 §7] after a failed first attempt it goes `open` once the line is back', async () => {
      const h = await setup();
      await h.drop();
      await h.line.open();

      await h.restore();

      expect(h.line.health().state).toBe('open');
      await greet(h);
    });

    it('[13 §7] close() ends the retries', async () => {
      const h = await setup();
      await h.drop();
      await h.line.open();

      await h.line.close();
      await h.restore();
      // Twice: an attempt the first one started would end during the second.
      await h.clock.advance(millis(60_000));
      await h.clock.advance(millis(60_000));

      expect(h.line.health()).toMatchObject({ state: 'closed', lastOpenAt: null });
    });

    it('[13 §7] a drop gives `reconnecting` until the line is restored', async () => {
      const { h } = await opened();

      await h.drop();
      expect(h.line.health().state).toBe('reconnecting');
      await h.retry();
      expect(h.line.health().state).toBe('reconnecting');
      await h.restore();

      expect(h.line.health().state).toBe('open');
    });

    it('[13 §7] `consecutiveFailures` climbs while attempts fail', async () => {
      const { h } = await opened();
      await h.drop();
      const counts: number[] = [];

      for (let attempt = 0; attempt < 3; attempt += 1) {
        await h.retry();
        counts.push(h.line.health().consecutiveFailures);
      }

      const [first = 0, second = 0, third = 0] = counts;
      expect(first).toBeGreaterThan(0);
      expect(second).toBeGreaterThan(first);
      expect(third).toBeGreaterThan(second);
    });

    it('[13 §7] a reconnect resets `consecutiveFailures` and moves `lastOpenAt`', async () => {
      const { h } = await opened();
      const before = h.line.health().lastOpenAt ?? 0;
      await h.drop();
      await h.retry();
      await h.clock.advance(millis(1000));

      await h.restore();

      expect(h.line.health().consecutiveFailures).toBe(0);
      expect(h.line.health().lastOpenAt).toBeGreaterThan(before);
    });

    it('[13 §7] serial: bytes that arrived before flush() never reach `onData` after it', async (ctx) => {
      const { h, got } = await serialOnly(ctx);
      const stale = Buffer.from('stale');
      const fresh = Buffer.from('fresh');

      await h.arrive(stale);
      await h.line.flush();
      // What `onData` had before `flush()` resolved does not count.
      const mark = got().length;
      h.send(fresh);

      await vi.waitFor(() => {
        expect(got().subarray(-fresh.length)).toEqual(fresh);
      });
      expect(got().subarray(mark)).toEqual(fresh);
    });

    it('[13 §7] serial: bytes that arrive after flush() reach `onData`', async (ctx) => {
      const { h, got } = await serialOnly(ctx);

      await h.line.flush();
      h.send(EVERY_BYTE);

      await vi.waitFor(() => {
        expect(got()).toEqual(EVERY_BYTE);
      });
    });
  });
}
