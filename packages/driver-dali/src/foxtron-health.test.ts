import { describe, expect, it, vi } from 'vitest';

import type { DaliBusHealth } from './dali-bus-health.js';
import { DaliFrames } from './frames.js';
import {
  bench,
  onlineBench,
  openBench,
  rawMessage,
  type Bench,
} from './testing/foxtron-fixtures.js';

const OFF = DaliFrames.off({ kind: 'broadcast' });

const QUERY_POWER = [0x06, 0x03];

const powerQueries = (b: Bench): number[][] => b.writtenOfType(0x06);

function expectHealth(
  b: Bench,
  state: DaliBusHealth['state'],
  detail?: DaliBusHealth['detail'],
): void {
  const health = b.controller.health();
  expect({ state: health.state, detail: health.detail }).toEqual({ state, detail });
}

/** A send that nothing confirms. */
async function sendAndTimeOut(b: Bench): Promise<void> {
  const sending = await b.send(OFF);
  await b.advance(500);
  expect(sending.outcome).toMatchObject({ ok: false, kind: 'timeout' });
}

describe('dali-foxtron-ASCII health', () => {
  it('[18 §6.2] with nothing yet it is unknown, with no detail and lastGoodAt null', async () => {
    const b = await bench();
    expect(b.controller.health()).toEqual({ state: 'unknown', lastGoodAt: null });

    await b.line.open();
    await b.controller.open();

    expect(b.controller.health()).toEqual({ state: 'unknown', lastGoodAt: null });
  });

  it.each<[string, number[]]>([
    ['message 3', [0x03, 0x10, 0x19, 0x92, 0x08, 0xff]],
    ['message 4', [0x04, 0x10, 0x19, 0x92]],
    ['message 13', [0x0d, 0x10, 0x19, 0x92, 0x08, 0xff]],
    ['message 14', [0x0e, 0x10, 0x19, 0x92]],
    ['code 0', [0x05, 0x00]],
  ])('[18 §6.2] a readable %s makes it online, lastGoodAt from the clock', async (_name, data) => {
    const b = await openBench();
    await b.advance(100);

    await b.receive(...data);

    expectHealth(b, 'online');
    expect(b.controller.health().lastGoodAt).toEqual(new Date(100));
  });

  it.each<[string, Uint8Array | number[]]>([
    ['message 4 of bit length 0', [0x04, 0x00]],
    ['message 14 of bit length 0', [0x0e, 0x00]],
    ['a message with a wrong checksum', rawMessage('0E10FF00E3')],
  ])('[18 §6.2] %s does not make it online', async (_name, input) => {
    const b = await openBench();

    if (input instanceof Uint8Array) b.line.feed(input);
    else await b.receive(...input);
    await b.advance(100);

    expectHealth(b, 'unknown');
    expect(b.controller.health().lastGoodAt).toBeNull();
  });

  it.each<[number, DaliBusHealth['state'], DaliBusHealth['detail']]>([
    [1, 'offline', 'short-circuit'],
    [2, 'offline', 'mains-voltage'],
    [3, 'offline', 'unsuitable-power-supply'],
    [4, 'degraded', 'buffer-full'],
    [5, 'degraded', 'checksum-error'],
    [6, 'degraded', 'invalid-command'],
  ])('[18 §12] code %d is %s, %s', async (code, state, detail) => {
    const b = await onlineBench();

    await b.receive(0x05, code);

    expectHealth(b, state, detail);
  });

  it('[18 §6.2] a send that times out makes it degraded; lastGoodAt stays', async () => {
    const b = await onlineBench();
    await b.advance(100);

    await sendAndTimeOut(b);

    expectHealth(b, 'degraded');
    expect(b.controller.health().lastGoodAt).toEqual(new Date(0));
  });

  it('[18 §6.2] a power status not answered within 500 ms makes it degraded', async () => {
    const b = await openBench();

    await b.advance(499);
    expectHealth(b, 'unknown');
    await b.advance(1);

    expectHealth(b, 'degraded');
  });

  it('[18 §6.2] with the line down at open() it is offline', async () => {
    const b = await bench();
    b.line.failOpen(1);
    await b.line.open();
    await b.controller.open();

    await b.advance(5_000);

    expectHealth(b, 'offline');
  });

  it('[18 §6.2] with the line dropped it is offline', async () => {
    const b = await onlineBench();

    b.line.drop();
    await b.advance(5_000);

    expectHealth(b, 'offline');
  });

  it('[18 §12] degraded never replaces offline: a timeout leaves short-circuit', async () => {
    const b = await onlineBench();
    await b.receive(0x05, 0x01);

    await sendAndTimeOut(b);
    expectHealth(b, 'offline', 'short-circuit');

    await b.receive(0x05, 0x04);
    expectHealth(b, 'offline', 'short-circuit');
  });

  it('[18 §6.2] online replaces offline and clears the detail', async () => {
    const b = await onlineBench();
    await b.receive(0x05, 0x01);
    await b.advance(100);

    await b.receive(0x04, 0x10, 0x19, 0x92);

    expectHealth(b, 'online');
    expect(b.controller.health().lastGoodAt).toEqual(new Date(100));
  });

  it('[18 §12] open() writes `06 03` once and does not wait for the answer', async () => {
    const b = await bench();
    await b.line.open();

    // Resolves with the clock standing still and nothing received.
    await b.controller.open();
    await b.advance(0);
    expect(powerQueries(b)).toEqual([QUERY_POWER]);

    await b.advance(20_000);
    expect(powerQueries(b)).toEqual([QUERY_POWER]);
  });

  it.each<[number, DaliBusHealth['state'], DaliBusHealth['detail']]>([
    [0, 'online', undefined],
    [1, 'offline', 'short-circuit'],
    [2, 'offline', 'mains-voltage'],
    [3, 'offline', 'unsuitable-power-supply'],
  ])(
    '[18 §6.2] `07 03 00 0%d` sets the health as that code and ends no send',
    async (code, state, detail) => {
      const b = await openBench();
      const sending = await b.send(OFF);

      await b.receive(0x07, 0x03, 0x00, code);

      expectHealth(b, state, detail);
      expect(sending.outcome).toBeUndefined();
    },
  );

  it.each([
    ['seen down by a poll', 6_000],
    ['back again between two polls', 100],
  ])(
    '[18 §12] a line that dropped and came back, %s, is asked once more within 5 s',
    async (_name, down) => {
      const b = await onlineBench();
      await b.advance(1_000);
      b.line.drop();
      await b.advance(down);
      expect(powerQueries(b)).toHaveLength(1);

      b.line.restore();
      await b.advance(5_000);
      expect(powerQueries(b)).toEqual([QUERY_POWER, QUERY_POWER]);

      await b.advance(20_000);
      expect(powerQueries(b)).toHaveLength(2);
    },
  );

  it('[18 §12] with the line down at open() it asks once, after the line came up', async () => {
    const b = await bench();
    b.line.failOpen(1);
    await b.line.open();
    await b.controller.open();
    await b.advance(5_000);
    expect(powerQueries(b)).toEqual([]);

    b.line.restore();
    await b.advance(5_000);
    expect(powerQueries(b)).toEqual([QUERY_POWER]);

    await b.advance(20_000);
    expect(powerQueries(b)).toHaveLength(1);
  });

  it('[18 §6.2] after close() the line is not looked at any more', async () => {
    const b = await onlineBench();
    const looked = vi.spyOn(b.line, 'health');
    await b.advance(5_000);
    expect(looked).toHaveBeenCalled();

    await b.controller.close();
    looked.mockClear();
    await b.advance(30_000);

    expect(looked).not.toHaveBeenCalled();
  });

  it('[18 §12] onHealth is called on a change of state or detail only', async () => {
    const b = await onlineBench();
    const seen = (): unknown[] => b.healths.map((h) => [h.state, h.detail]);
    expect(seen()).toEqual([['online', undefined]]);

    await b.advance(100);
    await b.receive(0x04, 0x10, 0x19, 0x92); // only lastGoodAt moves
    await b.receive(0x05, 0x01);
    await b.receive(0x05, 0x01);
    await b.receive(0x05, 0x02); // the detail alone changes
    await sendAndTimeOut(b); // degraded does not replace offline
    await b.advance(20_000);

    expect(seen()).toEqual([
      ['online', undefined],
      ['offline', 'short-circuit'],
      ['offline', 'mains-voltage'],
    ]);
  });
});
