import { describe, expect, it } from 'vitest';

import { address, tail } from './address.js';
import { deadlineFrom } from './deadline.js';
import { driverId } from './driver-id.js';
import type { Request, Response } from './envelope.js';
import { getMany } from './fan-in.js';
import { messageId } from './message-id.js';
import { millis } from './millis.js';
import { FakeClock } from './testing/fake-clock.js';
import { FakeMessaging } from './testing/fake-messaging.js';

const onboard = driverId('onboard');
const dali = driverId('dali');
const di1 = address(onboard, tail('di1'));
const di2 = address(onboard, tail('di2'));
const level = address(dali, tail('1', 'level'));

function answers(body: boolean): (req: Request) => Promise<Response> {
  return (req) =>
    Promise.resolve({ v: 1, id: messageId(`re-${req.id}`), re: req.id, ok: true, body });
}

function silent(): Promise<Response> {
  return new Promise(() => undefined);
}

describe('getMany', () => {
  it('[05 §13] partial results merge by address when one driver misses the deadline', async () => {
    const clock = new FakeClock();
    const messaging = new FakeMessaging(clock).peer(onboard, answers(false)).peer(dali, silent);

    const many = getMany(messaging, [di1, level], deadlineFrom(clock, millis(100)));
    await clock.advance(millis(100));
    const got = await many;

    expect([...got.keys()].sort()).toEqual([level, di1]);
    expect(got.get(di1)).toMatchObject({ ok: true, body: false });
    expect(got.get(level)).toMatchObject({ ok: false, error: { kind: 'deadline-exceeded' } });
  });

  it('[05 §13] an address listed twice is asked once', async () => {
    const clock = new FakeClock();
    const messaging = new FakeMessaging(clock).peer(onboard, answers(true));

    const got = await getMany(messaging, [di1, di2, di1]);

    expect(messaging.calls.map((req) => [req.method, req.address])).toEqual([
      ['GET', di1],
      ['GET', di2],
    ]);
    expect([...got.keys()].sort()).toEqual([di1, di2]);
  });

  it('[05 §2] a driver that is down fails only its own addresses', async () => {
    const clock = new FakeClock();
    const messaging = new FakeMessaging(clock)
      .peer(onboard, answers(false))
      .peer(dali, answers(true));
    messaging.linkDown(dali);

    const got = await getMany(messaging, [di1, level, di2]);

    expect(got.get(di1)).toMatchObject({ ok: true, body: false });
    expect(got.get(di2)).toMatchObject({ ok: true, body: false });
    expect(got.get(level)).toMatchObject({ ok: false, error: { kind: 'link-down' } });
  });

  it("[05 §2] every get has the caller's deadline", async () => {
    const clock = new FakeClock();
    const messaging = new FakeMessaging(clock)
      .peer(onboard, answers(false))
      .peer(dali, answers(true));
    const deadline = deadlineFrom(clock, millis(250));

    await getMany(messaging, [di1, di2, level], deadline);

    expect(messaging.calls.map((req) => req.deadline)).toEqual([deadline, deadline, deadline]);
  });
});
