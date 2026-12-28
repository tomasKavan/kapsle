import { millis, scheduleRepeating } from '@kapsle/module-sdk';
import type { Clock, Logger, RepeatingTask } from '@kapsle/module-sdk';

export type RampDirection = 'up' | 'down';

/** What a ramp drives: a gear or a group. */
export interface RampTarget {
  /** Sends one `UP` or `DOWN`; resolves once it is off the queue. */
  step(direction: RampDirection): Promise<unknown>;
  atLimit(direction: RampDirection): boolean;
  /** Reads the level back into the cache; `signal` aborts when a new loop starts. */
  readLevel(signal: AbortSignal): Promise<void>;
  dimming(state: RampDirection | 'none'): void;
}

/** One `UP`/`DOWN` ramps for about this long (18 §9.3). */
const STEP = millis(200);
/** A loop ends after this (18 §9.3). */
const LONGEST = millis(10_000);

/** The `up`/`down` loop of a gear or group and the level query that follows it (18 §9.3). */
export class Ramp {
  readonly #clock: Clock;
  readonly #log: Logger;
  readonly #target: RampTarget;
  #direction: RampDirection | 'none' = 'none';
  #loop: RepeatingTask | undefined;
  #query: AbortController | undefined;
  /** The last frame of a loop, done once it was sent. */
  #frame: Promise<void> = Promise.resolve();
  #frameAt = 0;
  #inFlight = 0;
  /** The `SET`s of the level under way. */
  readonly #sets = new Set<Promise<void>>();
  /** A `SET` of the level succeeded after the last frame of the loop: no query is needed. */
  #levelSet = false;
  #mark = 0;

  constructor(clock: Clock, log: Logger, target: RampTarget) {
    this.#clock = clock;
    this.#log = log;
    this.#target = target;
  }

  get direction(): RampDirection | 'none' {
    return this.#direction;
  }

  /** Changes with each loop started and each `SET` of the level that succeeded. */
  get mark(): number {
    return this.#mark;
  }

  /** Replaces a running loop; does nothing but end it when the gear is at the limit. */
  start(direction: RampDirection): void {
    if (this.#target.atLimit(direction)) {
      this.end();
      return;
    }
    this.#mark += 1;
    this.#query?.abort();
    this.#loop?.stop();
    const until = this.#clock.now() + LONGEST;
    this.#loop = scheduleRepeating(this.#clock, STEP, 'skip', () => {
      if (this.#clock.now() >= until || this.#target.atLimit(direction)) this.end();
      else if (this.#inFlight === 0) this.#send(direction);
      return Promise.resolve();
    });
    this.#show(direction);
    this.#send(direction);
  }

  /** Ends the loop; the level is read 200 ms after its last frame. */
  end(): void {
    if (this.#loop === undefined) return;
    this.#loop.stop();
    this.#loop = undefined;
    this.#show('none');
    const query = new AbortController();
    this.#query = query;
    this.#reconcile(query.signal).catch((error: unknown) => {
      if (!query.signal.aborted) this.#log.error('no level after a ramp', error);
    });
  }

  /** A `SET` of the level is under way; `done` tells whether it succeeded. */
  levelSet(done: Promise<boolean>): void {
    const noted: Promise<void> = done
      .then(
        (ok) => {
          if (!ok) return;
          this.#levelSet = true;
          this.#mark += 1;
        },
        // The sender reports it.
        () => undefined,
      )
      .finally(() => this.#sets.delete(noted));
    this.#sets.add(noted);
  }

  /** Resolves when no `SET` of the level is under way. */
  async setsSettled(): Promise<void> {
    while (this.#sets.size > 0) await Promise.all(this.#sets);
  }

  /** Leaves nothing pending, and reads nothing back. */
  dispose(): void {
    this.#loop?.stop();
    this.#loop = undefined;
    this.#query?.abort();
  }

  #send(direction: RampDirection): void {
    this.#inFlight += 1;
    this.#frame = this.#target
      .step(direction)
      .then(
        () => {
          this.#frameAt = this.#clock.now();
          this.#levelSet = false;
        },
        (error: unknown) => {
          this.#log.error('a ramp frame was not sent', error);
        },
      )
      .finally(() => {
        this.#inFlight -= 1;
      });
  }

  async #reconcile(signal: AbortSignal): Promise<void> {
    await this.#frame;
    const wait = Math.max(0, this.#frameAt + STEP - this.#clock.now());
    await this.#clock.sleep(millis(wait), signal);
    // A `SET` may start during the wait; a query queued behind it would read the level mid-fade.
    await this.setsSettled();
    if (!signal.aborted && !this.#levelSet) await this.#target.readLevel(signal);
  }

  #show(direction: RampDirection | 'none'): void {
    if (this.#direction === direction) return;
    this.#direction = direction;
    this.#target.dimming(direction);
  }
}
