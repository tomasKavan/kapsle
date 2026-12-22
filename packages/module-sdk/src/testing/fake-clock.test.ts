import { afterEach, describe, expect, it, vi } from 'vitest';

import { deadlineFrom, remaining } from '../deadline.js';
import { millis } from '../millis.js';
import { FakeCalendarClock } from './fake-calendar-clock.js';
import { FakeClock } from './fake-clock.js';

const START = '2026-03-01T12:00:00.000Z';

describe('[07 §8] calendar clock', () => {
  it('[07 §8] a CalendarClock step moves calendar.now() and changes no age', async () => {
    const clock = new FakeClock();
    const calendar = new FakeCalendarClock(START, clock);
    const at = clock.now();
    const deadline = deadlineFrom(clock, millis(1000));
    await clock.advance(millis(400));

    calendar.set('2026-03-01T11:00:00.000Z');

    expect(calendar.now().toISOString()).toBe('2026-03-01T11:00:00.000Z');
    expect(clock.now() - at).toBe(400);
    expect(remaining(clock, deadline)).toBe(600);
  });
});

describe('[07 §8.1] FakeClock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('[07 §8.1] starts at startMs, by default 0', () => {
    expect(new FakeClock().now()).toBe(0);
    expect(new FakeClock(millis(750)).now()).toBe(750);
  });

  it('[07 §8.1] time moves only by advance, never by a timer', async () => {
    vi.useFakeTimers();
    const clock = new FakeClock();
    let fired = false;
    const slept = clock.sleep(millis(100)).then(() => {
      fired = true;
    });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(clock.now()).toBe(0);
    expect(fired).toBe(false);

    vi.useRealTimers();
    await clock.advance(millis(100));
    await slept;
    expect(clock.now()).toBe(100);
    expect(fired).toBe(true);
  });

  it('[07 §8.1] advance fires due sleeps in order, same instant in call order', async () => {
    const clock = new FakeClock();
    const fired: [string, number][] = [];
    const sleep = (name: string, ms: number): void => {
      void clock.sleep(millis(ms)).then(() => fired.push([name, clock.now()]));
    };
    sleep('late', 300);
    sleep('first', 100);
    sleep('second', 100);
    sleep('middle', 200);
    sleep('not due', 301);

    await clock.advance(millis(300));

    expect(fired).toEqual([
      ['first', 100],
      ['second', 100],
      ['middle', 200],
      ['late', 300],
    ]);
    expect(clock.now()).toBe(300);
  });

  it('[07 §8.1] advance lets what it woke settle', async () => {
    const clock = new FakeClock();
    const steps: number[] = [];
    void (async () => {
      await clock.sleep(millis(100));
      // Some more turns of the microtask queue before the next sleep is made.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      steps.push(clock.now());
      await clock.sleep(millis(100));
      await Promise.resolve();
      steps.push(clock.now());
    })();

    await clock.advance(millis(250));

    expect(steps).toEqual([100, 200]);
    expect(clock.now()).toBe(250);
  });

  it('[07 §8.1] pending counts sleeps neither fired nor aborted', async () => {
    const clock = new FakeClock();
    const controller = new AbortController();
    expect(clock.pending).toBe(0);

    void clock.sleep(millis(100));
    void clock.sleep(millis(500));
    const aborted = clock.sleep(millis(500), controller.signal);
    expect(clock.pending).toBe(3);

    controller.abort(new Error('stop'));
    expect(clock.pending).toBe(2);
    await expect(aborted).rejects.toThrow('stop');

    await clock.advance(millis(100));
    expect(clock.pending).toBe(1);
  });
});

describe('[07 §8.1] FakeCalendarClock', () => {
  it('[07 §8.1] stays at its start when it follows no clock', async () => {
    const clock = new FakeClock();
    const calendar = new FakeCalendarClock(new Date(START));

    await clock.advance(millis(1000));

    expect(calendar.now().toISOString()).toBe(START);
  });

  it('[07 §8.1] moves with the FakeClock it follows', async () => {
    const clock = new FakeClock(millis(5000));
    const calendar = new FakeCalendarClock(START, clock);
    expect(calendar.now().toISOString()).toBe(START);

    await clock.advance(millis(1500));

    expect(calendar.now().toISOString()).toBe('2026-03-01T12:00:01.500Z');
  });

  it('[07 §8.1] set() steps the calendar and leaves the followed clock alone', async () => {
    const clock = new FakeClock();
    const calendar = new FakeCalendarClock(START, clock);
    void clock.sleep(millis(1000));

    calendar.set(new Date('2027-01-01T00:00:00.000Z'));

    expect(clock.now()).toBe(0);
    expect(clock.pending).toBe(1);
    await clock.advance(millis(500));
    expect(calendar.now().toISOString()).toBe('2027-01-01T00:00:00.500Z');
  });
});
