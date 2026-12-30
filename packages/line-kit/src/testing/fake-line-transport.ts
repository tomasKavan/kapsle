import { millis, type Clock, type Millis } from '@kapsle/module-sdk';

import type { LineHealth } from '../line-health.js';
import type { LineTransport } from '../line-transport.js';

interface Answer {
  readonly when: (written: Uint8Array) => boolean;
  readonly chunks: readonly Uint8Array[];
  readonly afterMs: Millis;
}

/**
 * A scripted line: the test plays the far end. Only `health()` follows the real one's rules
 * (13 §7.1).
 */
export class FakeLineTransport implements LineTransport {
  readonly #clock: Clock;
  #state: LineHealth['state'] = 'unknown';
  #failures = 0;
  #lastOpenAt: Millis | null = null;
  #failing = 0;
  // Aborted when the line goes, so a reply still on its way is lost with it.
  #up = new AbortController();
  readonly #listeners: ((bytes: Uint8Array) => void)[] = [];
  readonly #answers = new Set<Answer>();
  readonly #written: { bytes: Uint8Array; at: Millis }[] = [];
  readonly #flushed: Millis[] = [];

  constructor(opts: { readonly clock: Clock }) {
    this.#clock = opts.clock;
  }

  /** Every write of an open line; `at` is on the clock. */
  get written(): readonly { readonly bytes: Uint8Array; readonly at: Millis }[] {
    return this.#written;
  }

  /** Every `flush()` of an open line, on the clock. */
  get flushed(): readonly Millis[] {
    return this.#flushed;
  }

  open(): Promise<void> {
    if (this.#state === 'unknown') this.#attempt();
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.#state = 'closed';
    this.#up.abort();
    return Promise.resolve();
  }

  write(bytes: Uint8Array): Promise<void> {
    if (this.#state !== 'open') return this.#notOpen();
    const copy = Uint8Array.from(bytes);
    this.#written.push({ bytes: copy, at: this.#clock.now() });
    const answer = [...this.#answers].find((a) => a.when(copy));
    if (answer !== undefined) {
      this.#answers.delete(answer);
      this.#reply(answer);
    }
    return Promise.resolve();
  }

  flush(): Promise<void> {
    if (this.#state !== 'open') return this.#notOpen();
    this.#flushed.push(this.#clock.now());
    return Promise.resolve();
  }

  onData(cb: (bytes: Uint8Array) => void): void {
    this.#listeners.push(cb);
  }

  health(): LineHealth {
    return {
      state: this.#state,
      consecutiveFailures: this.#failures,
      lastOpenAt: this.#lastOpenAt,
    };
  }

  /** Bytes arrive, as given. A line that is not open receives nothing. */
  feed(bytes: Uint8Array): void {
    if (this.#state !== 'open') return;
    const copy = Uint8Array.from(bytes);
    for (const listener of this.#listeners) listener(copy);
  }

  /** Answers one write that `when` matches, `afterMs` later on the clock. */
  respond(
    when: (written: Uint8Array) => boolean,
    reply: Uint8Array | readonly Uint8Array[],
    afterMs = 0,
  ): void {
    const chunks = reply instanceof Uint8Array ? [reply] : [...reply];
    this.#answers.add({ when, chunks, afterMs: millis(afterMs) });
  }

  /** The open line goes: `reconnecting`. */
  drop(): void {
    if (this.#state !== 'open') return;
    this.#state = 'reconnecting';
    this.#failures += 1;
    this.#up.abort();
  }

  /** The next attempt of a `reconnecting` line. */
  restore(): void {
    if (this.#state === 'reconnecting') this.#attempt();
  }

  /** The next `times` attempts fail. */
  failOpen(times: number): void {
    this.#failing = times;
  }

  #attempt(): void {
    if (this.#failing > 0) {
      this.#failing -= 1;
      this.#failures += 1;
      this.#state = 'reconnecting';
      return;
    }
    this.#state = 'open';
    this.#failures = 0;
    this.#lastOpenAt = this.#clock.now();
    this.#up = new AbortController();
  }

  #reply(answer: Answer): void {
    this.#clock.sleep(answer.afterMs, this.#up.signal).then(
      () => {
        for (const chunk of answer.chunks) this.feed(chunk);
      },
      () => {
        // The line went first.
      },
    );
  }

  #notOpen(): Promise<never> {
    return Promise.reject(new Error(`the line is ${this.#state}`));
  }
}
