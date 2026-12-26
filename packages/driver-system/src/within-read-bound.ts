import { millis, type Clock } from '@kapsle/module-sdk';

import type { HostResult } from './system-host.js';

/** 17 §1: every read is bounded by 2 s. */
const READ_TIMEOUT = millis(2_000);

/** The answer of `call`, or a failure after 2 s. The call itself is left to run. */
export async function withinReadBound<T>(
  clock: Clock,
  call: Promise<HostResult<T>>,
): Promise<HostResult<T>> {
  const answered = new AbortController();
  const tooLate: HostResult<T> = { ok: false, kind: 'unreadable', detail: 'no answer within 2 s' };
  const late = clock.sleep(READ_TIMEOUT, answered.signal).then(
    () => tooLate,
    (error: unknown) => {
      if (!answered.signal.aborted) throw error;
      return tooLate;
    },
  );
  try {
    return await Promise.race([call, late]);
  } finally {
    answered.abort();
  }
}
