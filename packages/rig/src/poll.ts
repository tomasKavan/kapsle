/**
 * Asks until the answer is yes; `false` at the deadline.
 *
 * @param deadline on the clock of `performance.now()`
 * @param pauseMs between two questions
 * @param ask gets the time that is left, in ms
 */
export async function poll(
  deadline: number,
  pauseMs: number,
  ask: (left: number) => Promise<boolean>,
): Promise<boolean> {
  for (;;) {
    const left = deadline - performance.now();
    if (left <= 0) return false;
    if (await ask(left)) return true;
    const pause = Math.min(pauseMs, Math.max(0, deadline - performance.now()));
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}
