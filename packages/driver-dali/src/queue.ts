import type { CallOutcome } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliController } from './dali-controller.js';
import type { DaliPriority } from './dali-priority.js';
import type { DaliBusTransaction, DaliFrame } from './frame-model.js';

type Outcome = CallOutcome<DaliBusTransaction, DaliBusExceptionKind>;

interface Entry {
  readonly frames: readonly DaliFrame[];
  readonly priority: DaliPriority;
  readonly resolve: (outcomes: readonly Outcome[]) => void;
  readonly reject: (error: unknown) => void;
}

/** Frames that may wait per bus (18 §3.1). */
const MAX_WAITING = 64;

/** The queue of one bus: every sender goes through it (18 §3.1). */
export class DaliQueue {
  readonly #controller: DaliController;
  readonly #backlog: Record<DaliPriority, Entry[]> = { commissioning: [], set: [], poll: [] };
  #waiting = 0;
  #inFlight = 0;
  /** An entry still has frames to send: no other one may start. */
  #entryOpen = false;

  constructor(controller: DaliController) {
    this.#controller = controller;
  }

  /**
   * Sends `frames` as one entry: nothing of this queue goes between them.
   *
   * @returns the outcome of each frame sent, in order; a failed one is the last. An entry that does
   *   not fit in the queue resolves with one `buffer-full` outcome and nothing is sent.
   */
  run(frames: readonly DaliFrame[], priority: DaliPriority): Promise<readonly Outcome[]> {
    if (this.#waiting + frames.length > MAX_WAITING) {
      return Promise.resolve([
        {
          ok: false,
          kind: 'domain-error',
          domainErrorKind: 'buffer-full',
          detail: `${String(this.#waiting)} frames already wait for this bus`,
        },
      ]);
    }
    return new Promise((resolve, reject) => {
      this.#waiting += frames.length;
      this.#backlog[priority].push({ frames, priority, resolve, reject });
      this.#startNext();
    });
  }

  /** Starts waiting entries while the controller takes another frame. */
  #startNext(): void {
    const depth = this.#controller.queue?.depth ?? 1;
    while (!this.#entryOpen && this.#inFlight < depth) {
      const { commissioning, set, poll } = this.#backlog;
      const entry = commissioning.shift() ?? set.shift() ?? poll.shift();
      if (entry === undefined) return;
      this.#entryOpen = true;
      this.#inFlight += 1;
      void this.#send(entry);
    }
  }

  /** An entry holds one place in flight: a frame is sent once the one before it has succeeded. */
  async #send(entry: Entry): Promise<void> {
    const priorities = this.#controller.queue?.priorities === true;
    const outcomes: Outcome[] = [];
    let unsent = entry.frames.length;
    let open = true;
    try {
      for (const frame of entry.frames) {
        unsent -= 1;
        this.#waiting -= 1;
        const more = unsent > 0;
        if (!more) open = this.#entryOpen = false;
        const reply = this.#controller.send(frame, {
          ...(more && { more }),
          ...(priorities && { priority: entry.priority }),
        });
        this.#startNext();
        const outcome = await reply;
        outcomes.push(outcome);
        if (!outcome.ok) break;
      }
      entry.resolve(outcomes);
    } catch (error) {
      entry.reject(error);
    } finally {
      // a failed frame or an empty entry: the last frame was never sent
      if (open) this.#entryOpen = false;
      this.#waiting -= unsent;
      this.#inFlight -= 1;
      this.#startNext();
    }
  }
}
