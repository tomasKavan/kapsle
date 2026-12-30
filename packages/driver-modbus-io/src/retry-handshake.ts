import type { HwModbusKit } from '@kapsle/modbus-kit';
import { millis, type Clock, type Logger } from '@kapsle/module-sdk';

// 15 §9: the retry period of a failed handshake.
const RETRY_MS = millis(5000);

/**
 * Attempts the handshake of one unit until it succeeds or `signal` aborts (15 §9). A failure is
 * logged when it differs from the one before.
 *
 * @returns `false` when aborted
 */
export async function retryHandshake(
  attempt: () => ReturnType<HwModbusKit['handshake']>,
  clock: Clock,
  log: Logger,
  signal: AbortSignal,
): Promise<boolean> {
  // A call, so that the compiler does not take the flag as unchanged across an `await`.
  const aborted = (): boolean => signal.aborted;
  let last: string | undefined;
  while (!aborted()) {
    let failure: string;
    try {
      const result = await attempt();
      if (aborted()) return false;
      if (result.ok) return true;
      failure = [result.reason, result.detail].filter((part) => part !== undefined).join(': ');
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    if (failure !== last) log.info('the handshake failed, it is retried', { failure });
    last = failure;
    try {
      await clock.sleep(RETRY_MS, signal);
    } catch (error) {
      // An abort rejects the sleep; anything else is a bug.
      if (!aborted()) throw error;
    }
  }
  return false;
}
