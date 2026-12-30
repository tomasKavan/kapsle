/** Settles like `pending`, or with `undefined` once `signal` is aborted. */
export function unlessAborted<T>(pending: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const abort = (): void => {
      resolve(undefined);
    };
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    void pending.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', abort);
    });
  });
}

/** One holder at a time, in the order they asked (11 §2). */
export class LineLock {
  #tail: Promise<void> = Promise.resolve();

  /** The release of the lock, or `undefined` when `signal` was aborted before it was free. */
  async acquire(signal: AbortSignal): Promise<(() => void) | undefined> {
    const before = this.#tail;
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.#tail = before.then(() => held);
    const free = await unlessAborted(
      before.then(() => true),
      signal,
    );
    if (free === true && !signal.aborted) return release;
    release();
    return undefined;
  }
}
