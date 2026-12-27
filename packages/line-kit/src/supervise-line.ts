import { millis, type Clock, type Logger, type Millis } from '@kapsle/module-sdk';

import type { LineHealth } from './line-health.js';
import type { LineLink, LineLinkResult } from './line-link.js';
import type { LineTransport } from './line-transport.js';

// 13 §5: an attempt that has not succeeded after 5 s has failed.
const ATTEMPT_MS = millis(5_000);
// Not designed. A write or flush not done this long after its turn means a stuck line (02 §4.1).
const IO_MS = millis(5_000);
// The backoff numbers are not designed; as in `packages/main/src/link-connector.ts`.
const FIRST_DELAY_MS = 100;
const MAX_DELAY_MS = 5_000;
// A link that stayed up this long starts the delay again.
const STABLE_MS = 5_000;

/** The link that is up. */
interface Session {
  readonly link: LineLink;
  /** Aborted when the link is lost or closed. */
  readonly gone: AbortController;
  /** Settles when the last queued write or flush is over. */
  turn: Promise<void>;
}

/** Calls `late` when `ms` pass on `clock`, unless `signal` is aborted first. */
function after(clock: Clock, ms: Millis, signal: AbortSignal, late: () => void): void {
  void clock.sleep(ms, signal).then(late, (reason: unknown) => {
    if (!signal.aborted) throw reason;
  });
}

/** Resolves when `signal` is aborted. */
function aborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      resolve();
    };
    if (signal.aborted) done();
    else signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * The reconnect and health rules of 13 §5 over one way to open a link.
 *
 * @param where the path or `host:port`, for the log
 */
export function superviseLine(
  connect: (signal: AbortSignal) => Promise<LineLinkResult>,
  where: string,
  { clock, log }: { readonly clock: Clock; readonly log: Logger },
): LineTransport {
  const stop = new AbortController();
  const listeners: ((bytes: Uint8Array) => void)[] = [];
  // Attempts given up whose link is still to be closed.
  const abandoned = new Set<Promise<void>>();
  let state: LineHealth['state'] = 'unknown';
  let failures = 0;
  let lastOpenAt: Millis | null = null;
  let session: Session | undefined;
  let opened: Promise<void> | undefined;
  let closed: Promise<void> | undefined;
  let running: Promise<void> | undefined;

  // A call, so the compiler does not take the answer from before an `await`.
  const stopped = (): boolean => stop.signal.aborted;

  const failed = (detail: string): void => {
    state = 'reconnecting';
    failures += 1;
    if (failures === 1) log.warn('line failed, retrying', { line: where, detail });
  };

  const lose = (lost: Session, detail: string): void => {
    if (session !== lost) return;
    session = undefined;
    failed(detail);
    lost.gone.abort();
    void lost.link.close();
  };

  /** One attempt, over after `ATTEMPT_MS` or on `close()`. */
  const attempt = async (): Promise<LineLinkResult> => {
    const over = new AbortController();
    const timer = new AbortController();
    const pending = connect(over.signal);
    const giveUp = (): void => {
      if (over.signal.aborted) return;
      over.abort();
      const release = pending.then(async (late) => {
        if (late.ok) await late.link.close();
        abandoned.delete(release);
      });
      // At once, so a `close()` that gives the attempt up also waits for it.
      abandoned.add(release);
    };
    stop.signal.addEventListener('abort', giveUp);
    after(clock, ATTEMPT_MS, timer.signal, giveUp);
    const result = await Promise.race([pending, aborted(over.signal)]);
    timer.abort();
    stop.signal.removeEventListener('abort', giveUp);
    if (result !== undefined && !over.signal.aborted) return result;
    return { ok: false, detail: `no success after ${String(ATTEMPT_MS)} ms` };
  };

  /** Makes `link` the open one and resolves once it is gone. */
  const serve = (link: LineLink, attempted: () => void): Promise<void> => {
    const up: Session = { link, gone: new AbortController(), turn: Promise.resolve() };
    session = up;
    state = 'open';
    failures = 0;
    lastOpenAt = clock.now();
    link.start({
      onData(bytes) {
        if (session !== up) return;
        for (const listener of listeners) listener(bytes);
      },
      onLost(detail) {
        lose(up, detail);
      },
    });
    attempted();
    return aborted(up.gone.signal);
  };

  /** Attempts until `close()`. `attempted` is called when the first attempt is over. */
  const run = async (attempted: () => void): Promise<void> => {
    let delay = FIRST_DELAY_MS;
    while (!stopped()) {
      const result = await attempt();
      // `close` may have been called during the attempt.
      if (stopped()) {
        if (result.ok) await result.link.close();
        break;
      }
      if (!result.ok) {
        failed(result.detail);
        attempted();
      } else {
        const upSince = clock.now();
        await serve(result.link, attempted);
        if (clock.now() - upSince >= STABLE_MS) delay = FIRST_DELAY_MS;
      }
      await clock.sleep(millis(delay), stop.signal).catch((reason: unknown) => {
        if (!stopped()) throw reason;
      });
      delay = Math.min(delay * 2, MAX_DELAY_MS);
    }
    attempted();
  };

  /** Runs one operation whose turn has come; rejects when the link goes or the operation hangs. */
  const perform = async (
    used: Session,
    operation: (link: LineLink) => Promise<void>,
  ): Promise<void> => {
    if (used.gone.signal.aborted) throw new Error(`the line ${where} was lost`);
    const timer = new AbortController();
    after(clock, IO_MS, timer.signal, () => {
      lose(used, `a write or flush not done after ${String(IO_MS)} ms`);
    });
    let gone = (): void => {};
    const lost = new Promise<never>((_, reject) => {
      gone = (): void => {
        reject(new Error(`the line ${where} was lost`));
      };
    });
    // Removed below: a listener for each write would pile up on a link that stays up.
    used.gone.signal.addEventListener('abort', gone);
    try {
      await Promise.race([operation(used.link), lost]);
    } finally {
      timer.abort();
      used.gone.signal.removeEventListener('abort', gone);
    }
  };

  // One after another: the flush of the OS also drops unsent output, and the wait for a
  // turn must not count against the deadline.
  const use = (operation: (link: LineLink) => Promise<void>): Promise<void> => {
    const used = session;
    if (used === undefined) return Promise.reject(new Error(`the line ${where} is ${state}`));
    const result = used.turn.then(() => perform(used, operation));
    // The caller gets the failure from `result`; the next one runs either way.
    const settled = (): void => {};
    used.turn = result.then(settled, settled);
    return result;
  };

  const shutDown = async (): Promise<void> => {
    state = 'closed';
    stop.abort();
    const last = session;
    session = undefined;
    last?.gone.abort();
    await last?.link.close();
    // It ends soon after `stop`, and closes a link that an attempt made just before.
    await running;
    // Bounded: an open that never ends must not hold `close()` for ever.
    const timer = new AbortController();
    const late = new Promise<void>((resolve) => {
      after(clock, ATTEMPT_MS, timer.signal, resolve);
    });
    await Promise.race([Promise.all(abandoned), late]);
    timer.abort();
  };

  return {
    open() {
      if (closed !== undefined) return Promise.resolve();
      opened ??= new Promise((resolve) => {
        state = 'connecting';
        running = run(resolve);
      });
      return opened;
    },
    close() {
      closed ??= shutDown();
      return closed;
    },
    write(bytes) {
      // A copy: the caller may reuse its buffer before the link is done with it.
      const copy = Buffer.from(bytes);
      return use((link) => link.write(copy));
    },
    flush: () => use((link) => link.flush()),
    onData(cb) {
      listeners.push(cb);
    },
    health: () => ({ state, consecutiveFailures: failures, lastOpenAt }),
  };
}
