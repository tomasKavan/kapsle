import { describe, expect, it } from 'vitest';

import { deadlineFrom, remaining, signalFor } from './deadline.js';
import { millis } from './millis.js';
import { FakeClock } from './testing/fake-clock.js';

describe('[07 §8] deadlines', () => {
  it('[07 §8] signalFor aborts when the deadline is reached and not before', async () => {
    const clock = new FakeClock(millis(500));
    const signal = signalFor(clock, deadlineFrom(clock, millis(1000)));

    await clock.advance(millis(999));
    expect(signal.aborted).toBe(false);
    await clock.advance(millis(1));
    expect(signal.aborted).toBe(true);
  });

  it('[07 §8] signalFor aborts at once for a deadline already past', async () => {
    const clock = new FakeClock();
    const deadline = deadlineFrom(clock, millis(100));
    await clock.advance(millis(200));

    expect(signalFor(clock, deadline).aborted).toBe(true);
  });

  it('[07 §8] signalFor aborts at once for a deadline reached just now', () => {
    const clock = new FakeClock();

    expect(signalFor(clock, deadlineFrom(clock, millis(0))).aborted).toBe(true);
  });

  it('[07 §8] remaining counts down and is clamped at 0', async () => {
    const clock = new FakeClock();
    const deadline = deadlineFrom(clock, millis(1000));

    await clock.advance(millis(400));
    expect(remaining(clock, deadline)).toBe(600);
    await clock.advance(millis(600));
    expect(remaining(clock, deadline)).toBe(0);
    await clock.advance(millis(5000));
    expect(remaining(clock, deadline)).toBe(0);
  });

  it('[02 §1.1] deadlineFrom rejects a result out of range', () => {
    const clock = new FakeClock(millis(Number.MAX_VALUE));

    expect(() => deadlineFrom(clock, millis(Number.MAX_VALUE))).toThrow(RangeError);
  });

  it('[07 §8] a deadline crosses to a clock with another origin as a duration', async () => {
    const sender = new FakeClock(millis(10_000));
    const receiver = new FakeClock(millis(500));
    const sent = deadlineFrom(sender, millis(1000));
    await sender.advance(millis(300));

    const duration = remaining(sender, sent);
    const rebuilt = deadlineFrom(receiver, duration);

    expect(duration).toBe(700);
    expect(rebuilt).toBe(1200);
    expect(remaining(receiver, rebuilt)).toBe(700);
  });
});
