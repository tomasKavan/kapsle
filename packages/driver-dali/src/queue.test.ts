import { setImmediate } from 'node:timers/promises';

import type { CallOutcome } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { DaliFrames } from './frames.js';
import type { DaliBusExceptionKind, DaliBusTransaction, DaliFrame } from './index.js';
import { DaliQueue } from './queue.js';
import { FakeDaliController } from './testing/index.js';

type Outcome = CallOutcome<DaliBusTransaction, DaliBusExceptionKind>;
type Options = ConstructorParameters<typeof FakeDaliController>[0];

const gear = { kind: 'short', address: 5 } as const;

/** A frame of its own for each level 1-254. */
const frame = (level: number): DaliFrame => DaliFrames.dapc(gear, level);

/** `frame(from)` … `frame(to)`. */
const frames = (from: number, to: number): DaliFrame[] =>
  Array.from({ length: to - from + 1 }, (_, i) => frame(from + i));

const done = (forward: DaliFrame): Outcome => ({
  ok: true,
  result: { forward, origin: 'self', observedAt: new Date(0) },
});

const unreachable: Outcome = { ok: false, kind: 'unreachable', detail: 'no line' };
const bufferFull: Outcome = {
  ok: false,
  kind: 'domain-error',
  domainErrorKind: 'buffer-full',
  detail: 'converter queue full',
};
const refused = [
  expect.objectContaining({ ok: false, kind: 'domain-error', domainErrorKind: 'buffer-full' }),
];

/** Lets the queue send all it can; no time is waited. */
const settle = (): Promise<void> => setImmediate();

/** A bus that answers every frame that no earlier `reply` matched. */
function bus(
  opts?: Options,
  replies: readonly (readonly [DaliFrame, Outcome])[] = [],
): FakeDaliController {
  const controller = new FakeDaliController(opts);
  for (const [match, outcome] of replies) controller.reply(match, outcome);
  controller.reply(() => true, done(frame(1)));
  return controller;
}

const sent = (controller: FakeDaliController): DaliFrame[] => controller.sent.map((s) => s.frame);

const more = (controller: FakeDaliController): boolean[] =>
  controller.sent.map((s) => s.more ?? false);

/** Puts `frame(1)` in flight and holds it there. */
async function busy(queue: DaliQueue, controller: FakeDaliController) {
  const release = controller.hold(frame(1));
  const run = queue.run([frame(1)], 'set');
  await settle();
  return { release, run };
}

/** `count` entries of one frame each: `frame(from)`, `frame(from + 1)`, … */
const singles = (queue: DaliQueue, from: number, count: number) =>
  frames(from, from + count - 1).map((f) => queue.run([f], 'set'));

describe('DaliQueue: order', () => {
  it('[18 §3.1] commissioning goes before set, set before poll', async () => {
    const controller = bus();
    const queue = new DaliQueue(controller);
    const first = await busy(queue, controller);

    const runs = [
      first.run,
      queue.run([frame(2)], 'poll'),
      queue.run([frame(3)], 'set'),
      queue.run([frame(4)], 'commissioning'),
    ];
    first.release();
    await Promise.all(runs);

    expect(sent(controller)).toEqual([1, 4, 3, 2].map(frame));
  });

  it('[18 §3.1] is FIFO inside a priority', async () => {
    const controller = bus();
    const queue = new DaliQueue(controller);
    const first = await busy(queue, controller);

    const runs = [
      first.run,
      queue.run([frame(2)], 'set'),
      queue.run([frame(3)], 'poll'),
      queue.run([frame(4)], 'commissioning'),
      queue.run([frame(5)], 'set'),
      queue.run([frame(6)], 'poll'),
      queue.run([frame(7)], 'commissioning'),
    ];
    first.release();
    await Promise.all(runs);

    expect(sent(controller)).toEqual([1, 4, 7, 2, 5, 3, 6].map(frame));
  });

  it('[18 §3.1] one frame is in flight without `queue`; each caller gets its own outcome', async () => {
    const controller = bus(undefined, [
      [frame(1), done(frame(1))],
      [frame(2), unreachable],
      [frame(3), done(frame(3))],
    ]);
    const queue = new DaliQueue(controller);
    const releases = frames(1, 3).map((f) => controller.hold(f));

    const runs = singles(queue, 1, 3);

    for (const [index, release] of releases.entries()) {
      await settle();
      expect(controller.sent).toHaveLength(index + 1);
      release();
    }
    await expect(Promise.all(runs)).resolves.toEqual([
      [done(frame(1))],
      [unreachable],
      [done(frame(3))],
    ]);
  });

  it('[18 §3.1] a SET waits for the frame in flight, then goes before the next ramp frame', async () => {
    const controller = bus();
    const queue = new DaliQueue(controller);
    const ramp = DaliFrames.up(gear);
    const poll = DaliFrames.stepUp(gear);
    const set = DaliFrames.dapc({ kind: 'short', address: 9 }, 100);
    const release = controller.hold(ramp);

    const runs = [queue.run([ramp], 'set')];
    await settle();
    runs.push(queue.run([poll], 'poll'));
    runs.push(queue.run([set], 'set'));
    await settle();
    expect(sent(controller)).toEqual([ramp]);
    runs.push(queue.run([ramp], 'set'));
    release();
    await Promise.all(runs);

    expect(sent(controller)).toEqual([ramp, set, ramp, poll]);
  });
});

describe('DaliQueue: entries', () => {
  const dtr = DaliFrames.setDtr(3);
  const store = DaliFrames.storeDtrAsFadeTime(gear);

  it('[18 §12] setDtr and the frame that reads it are sent with `more` on the first only', async () => {
    const controller = bus();

    const outcomes = await new DaliQueue(controller).run([dtr, store], 'set');

    expect(sent(controller)).toEqual([dtr, store]);
    expect(more(controller)).toEqual([true, false]);
    expect(outcomes).toHaveLength(2);
  });

  it('[18 §12] a commissioning frame queued in between goes after both', async () => {
    const controller = bus();
    const queue = new DaliQueue(controller);
    const releaseFirst = controller.hold(dtr);
    const releaseSecond = controller.hold(store);

    const runs = [queue.run([dtr, store], 'set')];
    await settle();
    runs.push(queue.run([DaliFrames.compare()], 'commissioning'));
    releaseFirst();
    await settle();
    expect(sent(controller)).toEqual([dtr, store]);
    releaseSecond();
    await Promise.all(runs);

    expect(sent(controller)).toEqual([dtr, store, DaliFrames.compare()]);
  });

  it.each<[string, Outcome]>([
    ['unreachable', unreachable],
    ['timeout', { ok: false, kind: 'timeout', detail: 'no reply' }],
    [
      'domain-error',
      { ok: false, kind: 'domain-error', domainErrorKind: 'controller-error', detail: 'fault' },
    ],
  ])(
    '[18 §12] a first frame that fails with %s sends nothing more; the next entry goes on',
    async (_kind, failure) => {
      const controller = bus(undefined, [[dtr, failure]]);
      const queue = new DaliQueue(controller);

      const first = queue.run([dtr, store], 'set');
      const next = queue.run([frame(2)], 'set');

      await expect(first).resolves.toEqual([failure]);
      await expect(next).resolves.toHaveLength(1);
      expect(sent(controller)).toEqual([dtr, frame(2)]);
    },
  );

  it('[18 §3.1] a failed frame in the middle ends the entry', async () => {
    const controller = bus(undefined, [[frame(2), unreachable]]);

    const outcomes = await new DaliQueue(controller).run(frames(1, 3), 'set');

    expect(outcomes).toEqual([done(frame(1)), unreachable]);
    expect(sent(controller)).toEqual(frames(1, 2));
  });

  it('[18 §3.1] an entry of three frames has `more` on all but the last', async () => {
    const controller = bus();

    const outcomes = await new DaliQueue(controller).run(frames(1, 3), 'set');

    expect(sent(controller)).toEqual(frames(1, 3));
    expect(more(controller)).toEqual([true, true, false]);
    expect(outcomes).toHaveLength(3);
  });

  it('[18 §12] a sendTwice frame is one send', async () => {
    const controller = bus();

    const outcomes = await new DaliQueue(controller).run([DaliFrames.reset(gear)], 'set');
    await settle();

    expect(sent(controller)).toEqual([DaliFrames.reset(gear)]);
    expect(outcomes).toHaveLength(1);
  });
});

describe('DaliQueue: a controller with its own queue', () => {
  it.each([2, 3])('[18 §3.1] depth %i: at most that many frames are in flight', async (depth) => {
    const controller = bus({ queue: { depth } });
    const queue = new DaliQueue(controller);
    const releases = frames(1, 5).map((f) => controller.hold(f));

    const runs = singles(queue, 1, 5);
    await settle();

    for (const [index, release] of releases.entries()) {
      expect(controller.sent).toHaveLength(Math.min(depth + index, 5));
      release();
      await settle();
    }
    await Promise.all(runs);
    expect(sent(controller)).toEqual(frames(1, 5));
  });

  it('[18 §3.1] depth 2: nothing goes between the frames of one entry', async () => {
    const controller = bus({ queue: { depth: 2 } });
    const queue = new DaliQueue(controller);
    const release = controller.hold(frame(1));

    const runs = [queue.run(frames(1, 2), 'set')];
    await settle();
    runs.push(queue.run([frame(3)], 'commissioning'));
    await settle();
    release();
    await Promise.all(runs);

    expect(sent(controller)).toEqual(frames(1, 3));
  });

  it('[18 §3.1] priorities true: `priority` is passed on', async () => {
    const controller = bus({ queue: { depth: 1, priorities: true } });
    const queue = new DaliQueue(controller);

    await queue.run([frame(1)], 'commissioning');
    await queue.run([frame(2)], 'set');
    await queue.run(frames(3, 4), 'poll');

    expect(controller.sent.map((s) => s.priority)).toEqual([
      'commissioning',
      'set',
      'poll',
      'poll',
    ]);
  });

  it.each<[string, Options]>([
    ['no `queue`', undefined],
    ['no `priorities`', { queue: { depth: 2 } }],
    ['priorities false', { queue: { depth: 2, priorities: false } }],
  ])('[18 §3.1] %s: `priority` is not passed on', async (_name, opts) => {
    const controller = bus(opts);

    await new DaliQueue(controller).run([frame(1)], 'commissioning');

    expect(controller.sent).toHaveLength(1);
    expect(controller.sent[0]?.priority).toBeUndefined();
  });

  it('[18 §3.1] priorities true: the own backlog is still ordered first', async () => {
    const controller = bus({ queue: { depth: 2, priorities: true } });
    const queue = new DaliQueue(controller);
    const releaseFirst = controller.hold(frame(1));
    const releaseSecond = controller.hold(frame(2));

    const runs = singles(queue, 1, 2);
    await settle();
    runs.push(queue.run([frame(3)], 'poll'));
    runs.push(queue.run([frame(4)], 'set'));
    runs.push(queue.run([frame(5)], 'commissioning'));
    await settle();
    expect(controller.sent).toHaveLength(2);
    releaseFirst();
    releaseSecond();
    await Promise.all(runs);

    expect(sent(controller)).toEqual([1, 2, 5, 4, 3].map(frame));
  });
});

describe('DaliQueue: the limit', () => {
  it('[18 §3.1] takes 64 waiting frames; one more answers buffer-full and is not sent', async () => {
    const controller = bus();
    const queue = new DaliQueue(controller);
    const first = await busy(queue, controller);
    const releaseSecond = controller.hold(frame(2));

    const waiting = singles(queue, 2, 64);
    await expect(queue.run([frame(100)], 'commissioning')).resolves.toEqual(refused);

    // one has left the queue: room for one again
    first.release();
    await settle();
    const late = queue.run([frame(101)], 'set');
    await expect(queue.run([frame(102)], 'set')).resolves.toEqual(refused);

    releaseSecond();
    const outcomes = await Promise.all([first.run, ...waiting, late]);

    expect(outcomes.flat().filter((o) => !o.ok)).toEqual([]);
    expect(sent(controller)).toEqual([...frames(1, 65), frame(101)]);
  });

  it('[18 §3.1] does not count the frames in flight', async () => {
    const controller = bus({ queue: { depth: 3 } });
    const queue = new DaliQueue(controller);
    const release = controller.hold(() => true);

    const inFlight = singles(queue, 1, 3);
    await settle();
    const waiting = singles(queue, 4, 64);
    await expect(queue.run([frame(100)], 'set')).resolves.toEqual(refused);

    release();
    const outcomes = await Promise.all([...inFlight, ...waiting]);

    expect(outcomes.flat().filter((o) => !o.ok)).toEqual([]);
    expect(sent(controller)).toEqual(frames(1, 67));
  });

  it('[18 §3.1] counts frames, not entries; an entry that does not fit is refused whole', async () => {
    const controller = bus();
    const queue = new DaliQueue(controller);
    const first = await busy(queue, controller);

    // 31 entries of two frames: 62 wait
    const pairs = Array.from({ length: 31 }, (_, i) =>
      queue.run(frames(2 + 2 * i, 3 + 2 * i), 'set'),
    );
    await expect(queue.run(frames(100, 102), 'set')).resolves.toEqual(refused);
    const fits = queue.run(frames(110, 111), 'set');
    await expect(queue.run([frame(120)], 'set')).resolves.toEqual(refused);

    first.release();
    await Promise.all([first.run, ...pairs, fits]);

    expect(sent(controller)).toEqual([...frames(1, 63), ...frames(110, 111)]);
  });

  it("[18 §3.1] a controller's buffer-full reaches the caller; nothing is retried", async () => {
    const controller = bus(undefined, [[frame(1), bufferFull]]);

    const outcomes = await new DaliQueue(controller).run([frame(1)], 'set');
    await settle();

    expect(outcomes).toEqual([bufferFull]);
    expect(sent(controller)).toEqual([frame(1)]);
  });

  it('[18 §3.1] one queue per bus: a held and full one does not delay or fill another', async () => {
    const full = bus();
    const other = bus();
    const fullQueue = new DaliQueue(full);
    const first = await busy(fullQueue, full);
    const waiting = singles(fullQueue, 2, 64);

    await expect(new DaliQueue(other).run([frame(100)], 'poll')).resolves.toEqual([done(frame(1))]);
    expect(sent(other)).toEqual([frame(100)]);
    expect(full.sent).toHaveLength(1);

    first.release();
    await Promise.all([first.run, ...waiting]);
  });
});
