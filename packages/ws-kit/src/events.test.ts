import { driverId, tail } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { house, relayRig, type LinkSetup } from './testing/relay-fixtures.js';
import { deferred } from './testing/session-host-fixtures.js';
import {
  events,
  eventsAt,
  internal,
  mark,
  subscribe,
  vaults,
} from './testing/subscription-fixtures.js';

const level = 'd1:r1.level';

/** Two vaults, `r1` with level 1 and `r2` with level 2. */
const two = (): LinkSetup => ({ bind: vaults({ r1: 1, r2: 2 }) });

describe('events', () => {
  it("[33 §6.2] a driver's event goes out with its seq, those of one address in order", async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();
    await subscribe(r, client, level);
    const from = mark(client);

    for (const value of [8, 9, 10]) home.devices.r1.set('level', value);
    await r.settle();

    const got = events(client, from);
    expect(got.map(({ address, value }) => ({ address, value }))).toEqual(
      [8, 9, 10].map((value) => ({ address: level, value })),
    );
    const seqs = got.map(({ seq }) => seq ?? Number.NaN);
    expect(seqs.every(Number.isInteger)).toBe(true);
    expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
  });

  it('[33 §6.1] a pattern and a device tail: events carry the concrete address, by covers', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const pattern = await r.open();
    const device = await r.open();
    await subscribe(r, pattern, 'd1:*.level');
    await subscribe(r, device, 'd1:r1');
    const fromPattern = mark(pattern);
    const fromDevice = mark(device);

    home.devices.r1.set('level', 8);
    home.devices.r1.set('@', { on: true });
    await r.settle();

    expect(events(pattern, fromPattern)).toMatchObject([{ address: level, value: 8 }]);
    expect(events(pattern, fromPattern)).toHaveLength(1);
    // order is promised within one address only (33 §3)
    expect(
      events(device, fromDevice).sort((a, b) => a.address.localeCompare(b.address)),
    ).toMatchObject([
      { address: 'd1:r1', value: { on: true } },
      { address: level, value: 8 },
    ]);
    expect(events(device, fromDevice)).toHaveLength(2);
  });

  it('[05 §7.1] an event two subscriptions cover reaches each session once', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const both = await r.open();
    const narrow = await r.open();
    await subscribe(r, both, 'd1:r1', level);
    await subscribe(r, narrow, level);
    const fromBoth = mark(both);
    const fromNarrow = mark(narrow);

    home.devices.r1.set('level', 8);
    await r.settle();

    for (const got of [events(both, fromBoth), events(narrow, fromNarrow)]) {
      expect(got).toMatchObject([{ address: level, value: 8 }]);
      expect(got).toHaveLength(1);
    }
  });

  it('[29 §5] a forbidden field never goes out through a pattern or device subscription', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const first = await r.open();
    const second = await r.open();
    for (const client of [first, second]) await subscribe(r, client, 'd1:r1', 'd1:*');

    home.devices.r1.set('pin', '9999');
    home.devices.r1.set('level', 8);
    await r.settle();

    for (const client of [first, second]) {
      expect(eventsAt(client, level).at(-1)).toMatchObject({ value: 8 });
      expect(eventsAt(client, 'd1:r1.pin')).toEqual([]);
      // the events only: a random session id may hold such digits
      expect(JSON.stringify(events(client))).not.toMatch(/1234|9999/);
    }
  });

  it('[33 §6.2] a pattern or a device tail: one read per field covered', async () => {
    const r = relayRig({ d1: two() });
    const first = await r.open();
    await subscribe(r, first, 'd1:*.level', 'd1:r1');

    for (const [address, expected] of [
      [
        'd1:*.level',
        [
          { address: 'd1:r1.level', value: 1 },
          { address: 'd1:r2.level', value: 2 },
        ],
      ],
      [
        'd1:r1',
        [
          { address: 'd1:r1', value: { on: false } },
          { address: 'd1:r1.level', value: 1 },
        ],
      ],
    ] as const) {
      const client = await r.open();
      const before = r.links.d1.requests.length;
      await subscribe(r, client, address);

      const read = r.links.d1.requests.slice(before).map((req) => req.address);
      expect(read.sort()).toEqual(expected.map((event) => event.address));
      expect(events(client).sort((a, b) => a.address.localeCompare(b.address))).toEqual(expected);
    }
  });

  it("[33 §6.2] a read older than a driver's event is dropped", async () => {
    let holding = false;
    const answer = deferred();
    const home = house();
    const r = relayRig({
      d1: {
        ...home,
        answer: (req, at) => {
          if (!holding || at !== 'r1.level') return undefined;
          // the value as it was when the read came
          return answer.promise.then(() => ({ v: 1, id: req.id, re: req.id, ok: true, body: 7 }));
        },
      },
    });
    const first = await r.open();
    const second = await r.open();
    await subscribe(r, first, level);
    holding = true;

    await subscribe(r, second, level);
    home.devices.r1.set('level', 8);
    await r.settle();
    answer.resolve();
    await r.settle();

    expect(events(second)).toMatchObject([{ address: level, value: 8 }]);
    expect(events(second)).toHaveLength(1);
  });

  it('[33 §6.2] a failed read goes out as error unreachable with no value; a reading still has one', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();
    // not the fixture device's `unreachable()`: that fails readings too (09 §8.1, §3.15)
    r.links.d1.driver.kit.setReachable([tail('r1')], false);

    await subscribe(r, client, 'd1:r1');

    const error: unknown = expect.objectContaining({ kind: 'unreachable' });
    expect(eventsAt(client, 'd1:r1')).toEqual([{ address: 'd1:r1', error }]);
    expect(eventsAt(client, level).at(-1)).toMatchObject({ value: 7 });
  });

  it('[33 §6.2] SUBSCRIBE $unreachable: the current list, then each change', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const first = await r.open();
    const second = await r.open();
    const at = 'd1:$unreachable';
    await subscribe(r, first, at);
    await subscribe(r, second, at);
    expect(events(second)).toEqual([{ address: at, value: [] }]);
    const from = mark(second);

    home.devices.r1.unreachable();
    await r.settle();
    home.devices.r1.unreachable(false);
    await r.settle();

    expect(events(second, from)).toMatchObject([{ value: ['r1'] }, { value: [] }]);
    expect(events(second, from).every(({ seq }) => seq !== undefined)).toBe(true);
  });

  it('[29 §7] a tail that vanishes from the table ends its subscriptions and frees the slot', async () => {
    const r = relayRig({ d1: two() }, [], { maxSubscriptions: 1 });
    const client = await r.open();
    await subscribe(r, client, level);
    expect(internal(r.messaging)).toEqual([level]);

    r.links.d1.driver.unbind(tail('r1'));
    await r.settle();

    expect(internal(r.messaging)).toEqual([]);
    await subscribe(r, client, 'd1:r2.level');
  });

  it('[33 §5] a link that turns private while subscribed: no more events', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();
    await subscribe(r, client, level);
    const from = mark(client);

    r.messaging.privateLinks(driverId('d1'));
    await r.settle();
    home.devices.r1.set('level', 8);
    await r.settle();

    expect(eventsAt(client, level, from).filter(({ value }) => value !== undefined)).toEqual([]);
    expect(internal(r.messaging)).toEqual([]);
  });
});
