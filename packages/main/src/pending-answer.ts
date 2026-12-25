import { remaining, type Clock, type Deadline, type Response } from '@kapsle/module-sdk';

/** An answer that is still awaited. */
export interface PendingAnswer {
  /** Never rejects. */
  readonly response: Promise<Response>;
  /** Does nothing once there is an answer. */
  finish(response: Response): void;
}

/** Waits for one answer until `deadline`, then answers `late`. */
export function pendingAnswer(
  clock: Clock,
  deadline: Deadline,
  late: () => Response,
): PendingAnswer {
  const done = new AbortController();
  let resolve: (response: Response) => void = () => undefined;
  const response = new Promise<Response>((settle) => {
    resolve = settle;
  });
  const finish = (answer: Response): void => {
    if (done.signal.aborted) return;
    // Also ends the timer.
    done.abort();
    resolve(answer);
  };
  const left = remaining(clock, deadline);
  if (left === 0) finish(late());
  else {
    clock.sleep(left, done.signal).then(
      () => {
        finish(late());
      },
      // Aborted: the answer came first.
      () => undefined,
    );
  }
  return { response, finish };
}
