import { signalFor, type Clock, type Deadline } from '@kapsle/module-sdk';

/** The answer of `call`, or `tooLate` at the deadline. The call itself is left to run. */
export function withinDeadline<T>(
  clock: Clock,
  deadline: Deadline,
  call: Promise<T>,
  tooLate: T,
): Promise<T> {
  const late = new Promise<T>((resolve) => {
    const signal = signalFor(clock, deadline);
    if (signal.aborted) resolve(tooLate);
    else {
      signal.addEventListener('abort', () => {
        resolve(tooLate);
      });
    }
  });
  return Promise.race([call, late]);
}
