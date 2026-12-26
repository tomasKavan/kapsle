import type { Clock, Millis } from '@kapsle/module-sdk';

/** Waits for `work`, at most for `limit`; `late` is called when the time runs out first. */
export async function settleWithin(
  clock: Clock,
  limit: Millis,
  work: Promise<unknown>,
  late?: () => void,
): Promise<void> {
  const done = new AbortController();
  // rejects only when aborted: `work` came first
  const timeout = clock.sleep(limit, done.signal).then(late, () => undefined);
  try {
    await Promise.race([work, timeout]);
  } finally {
    done.abort();
  }
}
