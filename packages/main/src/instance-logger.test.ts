import type { Level, Logger } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { createInstanceLogger, type PostLogMessage } from './instance-logger.js';
import type { LogMessage } from './log-message.js';

const LEVELS: readonly Level[] = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];

/** Lets every pending promise callback run. No time passes. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A post that takes each message at once. */
function openPost() {
  const posted: LogMessage[] = [];
  const post: PostLogMessage = (message) => {
    posted.push(message);
  };
  return { post, posted };
}

/** A post that stays pending until the test lets it go. */
function blockedPost() {
  const posted: LogMessage[] = [];
  const pending: (() => void)[] = [];
  let open = false;
  const post: PostLogMessage = (message) => {
    posted.push(message);
    if (open) return undefined;
    return new Promise<void>((resolve) => pending.push(resolve));
  };
  const unblock = async () => {
    open = true;
    for (const resolve of pending.splice(0)) resolve();
    await settle();
  };
  return { post, posted, unblock };
}

/** A post whose first call fails in the given way. */
function failingOncePost(how: 'throws' | 'rejects') {
  const delivered: LogMessage[] = [];
  let failed = false;
  const post: PostLogMessage = (message) => {
    if (!failed) {
      failed = true;
      if (how === 'throws') throw new Error('channel closed');
      return Promise.reject(new Error('channel closed'));
    }
    delivered.push(message);
    return undefined;
  };
  return { post, delivered };
}

const msgs = (messages: readonly LogMessage[]) => messages.map((m) => m.msg);

const droppedWarning = (dropped: number) => ({ level: 'warn', fields: { dropped } });

describe('instance logger', () => {
  it.each(LEVELS)('[07 §3.2] %s posts one message with level, msg and fields', async (level) => {
    const { post, posted } = openPost();

    const log = createInstanceLogger(post);
    if (level === 'error' || level === 'fatal') log[level]('line', undefined, { unit: 3 });
    else log[level]('line', { unit: 3 });
    await settle();

    expect(posted).toEqual([{ level, msg: 'line', fields: { unit: 3 } }]);
  });

  it('[07 §3.2] child() adds its fields and leaves the parent unchanged', async () => {
    const { post, posted } = openPost();
    const log = createInstanceLogger(post);
    const child = log.child({ a: 1 });
    const grandchild = child.child({ b: 2 });

    grandchild.info('grandchild', { c: 3 });
    child.info('child');
    log.info('parent');
    await settle();

    expect(posted.map((m) => m.fields)).toEqual([{ a: 1, b: 2, c: 3 }, { a: 1 }, {}]);
  });

  it('[07 §3.5] correlationId from child() is in every message of that child', async () => {
    const { post, posted } = openPost();
    const child = createInstanceLogger(post).child({ correlationId: 'c1' });

    child.info('one');
    child.error('two', new Error('boom'));
    child.child({ step: 2 }).debug('three');
    await settle();

    expect(posted.map((m) => m.fields['correlationId'])).toEqual(['c1', 'c1', 'c1']);
  });

  it.each(['error', 'fatal'] as const)(
    '[07 §3.5] %s with an Error posts err with message and stack',
    async (level) => {
      const { post, posted } = openPost();
      const error = new Error('boom');

      createInstanceLogger(post)[level]('line', error, { unit: 3 });
      await settle();

      expect(posted).toMatchObject([
        { level, msg: 'line', fields: { unit: 3 }, err: { message: 'boom', stack: error.stack } },
      ]);
    },
  );

  it('[07 §3.2] the posted message is plain data', async () => {
    const { post, posted } = openPost();
    const log = createInstanceLogger(post).child({ nested: { list: [1, 'two'] } });

    log.info('line', { unit: 3 });
    log.error('failed', new Error('boom'));
    await settle();

    expect(posted).toHaveLength(2);
    for (const message of posted) expect(structuredClone(message)).toEqual(message);
    expect(posted[1]?.err).not.toBeInstanceOf(Error);
    expect(structuredClone(posted[1])?.err).toMatchObject({ message: 'boom' });
  });

  it('[07 §3.2] a call returns nothing while the post is still pending', () => {
    const { post } = blockedPost();
    const log: Logger = createInstanceLogger(post);

    // Typed as `unknown` to see what really comes back.
    const info: (msg: string) => unknown = log.info.bind(log);
    const error: (msg: string, err: unknown) => unknown = log.error.bind(log);

    expect(info('one')).toBeUndefined();
    expect(info('two')).toBeUndefined();
    expect(error('three', new Error('boom'))).toBeUndefined();
  });

  it.each(['throws', 'rejects'] as const)(
    '[07 §3.2] a post that %s does not reach the caller, later lines still go',
    async (how) => {
      const { post, delivered } = failingOncePost(how);
      const log = createInstanceLogger(post);

      expect(() => {
        log.info('lost');
      }).not.toThrow();
      await settle();
      log.info('next');
      log.info('last');
      await settle();

      // The loss is counted and reported before the next line (02 §2.3).
      expect(delivered).toMatchObject([droppedWarning(1), { msg: 'next' }, { msg: 'last' }]);
      expect(delivered).toHaveLength(3);
    },
  );

  it('[07 §3.2] an err that JSON cannot hold does not throw into the caller', async () => {
    const { post, posted } = openPost();
    const log = createInstanceLogger(post);

    expect(() => {
      log.error('bigint', 10n);
    }).not.toThrow();
    log.info('next');
    await settle();

    expect(msgs(posted)).toContain('next');
  });

  it('[07 §3.2] a field whose getter throws does not throw into the caller', async () => {
    const { post, posted } = openPost();
    const log = createInstanceLogger(post);
    const fields = {
      get broken(): never {
        throw new Error('getter');
      },
    };

    expect(() => {
      log.info('getter', fields);
    }).not.toThrow();
    log.info('next');
    await settle();

    expect(msgs(posted)).toContain('next');
  });

  it('[07 §3.2] while the post is blocked, lines queue and then go in order', async () => {
    const { post, posted, unblock } = blockedPost();
    const log = createInstanceLogger(post);

    for (const msg of ['0', '1', '2', '3']) log.info(msg);
    await settle();
    expect(msgs(posted)).toEqual(['0']);

    await unblock();
    expect(msgs(posted)).toEqual(['0', '1', '2', '3']);
  });

  it('[07 §3.2] a full queue drops the oldest line and keeps the newest', async () => {
    const { post, posted, unblock } = blockedPost();
    const log = createInstanceLogger(post, { queueLimit: 3 });

    // '0' is the post in flight; 3 more may wait.
    for (const msg of ['0', '1', '2', '3', '4', '5']) log.info(msg);
    await unblock();

    expect(posted).toHaveLength(5);
    expect(posted[0]?.msg).toBe('0');
    expect(posted[1]).toMatchObject(droppedWarning(2));
    expect(msgs(posted.slice(2))).toEqual(['3', '4', '5']);
  });

  it('[07 §3.2] the queue holds 1000 lines by default', async () => {
    const { post, posted, unblock } = blockedPost();
    const log = createInstanceLogger(post);

    // One in flight, 1000 waiting, one too many.
    for (let i = 0; i < 1002; i++) log.info(String(i));
    await unblock();

    expect(posted).toHaveLength(1002);
    expect(posted[1]).toMatchObject(droppedWarning(1));
    expect(posted[2]?.msg).toBe('2');
    expect(posted.at(-1)?.msg).toBe('1001');
  });

  it('[07 §3.2] children share the one queue and its bound', async () => {
    const { post, posted, unblock } = blockedPost();
    const log = createInstanceLogger(post, { queueLimit: 2 });
    const a = log.child({ child: 'a' });
    const b = log.child({ child: 'b' });

    log.info('in flight');
    a.info('a1');
    b.info('b1');
    a.info('a2');
    log.info('parent');
    await settle();
    expect(msgs(posted)).toEqual(['in flight']);

    await unblock();
    expect(posted[1]).toMatchObject(droppedWarning(2));
    expect(msgs(posted.slice(2))).toEqual(['a2', 'parent']);
    expect(posted).toHaveLength(4);
  });
});
