/**
 * A chain of async changes that run one at a time, in the order they are asked for.
 *
 * @returns what adds a change to the chain and settles as that change does
 */
export function inTurn(): <T>(change: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (change) => {
    const next = last.then(change);
    // The caller of the failed change gets its error; the next one runs all the same.
    last = next.catch(() => undefined);
    return next;
  };
}
