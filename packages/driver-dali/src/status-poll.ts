import { millis, scheduleRepeating } from '@kapsle/module-sdk';
import type { Clock, Logger, RepeatingTask } from '@kapsle/module-sdk';

import type { Gear } from './gear.js';

/** Fixed, with no config key (18 §10). */
const INTERVAL = millis(5 * 60_000);

/** The `status` poll of one bus: a round at start and every 5 minutes (18 §10). */
export class StatusPoll {
  readonly #gears: () => Iterable<Gear>;
  readonly #log: Logger;
  #task: RepeatingTask | undefined;
  #running = false;
  #stopped = false;

  constructor(gears: () => Iterable<Gear>, log: Logger) {
    this.#gears = gears;
    this.#log = log;
  }

  start(clock: Clock): void {
    this.#task = scheduleRepeating(clock, INTERVAL, 'skip', () => {
      this.#run();
      return Promise.resolve();
    });
    this.#run();
  }

  stop(): void {
    this.#stopped = true;
    this.#task?.stop();
  }

  /** Skipped while the round before is not done. */
  #run(): void {
    if (this.#running) return;
    this.#running = true;
    this.#round()
      .catch((error: unknown) => {
        this.#log.error('a status round failed', error);
      })
      .finally(() => {
        this.#running = false;
      });
  }

  /** One query at a time: 64 at once would fill the queue (18 §10). */
  async #round(): Promise<void> {
    for (const gear of [...this.#gears()]) {
      if (this.#stopped) return;
      await gear.pollStatus();
    }
  }
}
