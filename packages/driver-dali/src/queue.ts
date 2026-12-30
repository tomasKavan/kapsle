import type { CallOutcome } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliController } from './dali-controller.js';
import type { DaliPriority } from './dali-priority.js';
import type { DaliBusTransaction, DaliFrame } from './frame-model.js';

type Outcome = CallOutcome<DaliBusTransaction, DaliBusExceptionKind>;

/** The frames of an entry, or what gives them when the entry's turn comes (18 §10.1). */
export type EntryFrames = readonly DaliFrame[] | (() => readonly DaliFrame[]);

/** Runs with the outcomes before the next entry takes its turn. */
export type EntrySettled = (outcomes: readonly Outcome[]) => void;

interface Entry {
  readonly frames: EntryFrames;
  /** The places held in the queue; one while the frames are not yet given. */
  readonly places: number;
  readonly settled: EntrySettled | undefined;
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
  run(
    frames: EntryFrames,
    priority: DaliPriority,
    settled?: EntrySettled,
  ): Promise<readonly Outcome[]> {
    const places = typeof frames === 'function' ? 1 : frames.length;
    if (this.#waiting + places > MAX_WAITING) {
      const refused = this.#refused();
      settled?.(refused);
      return Promise.resolve(refused);
    }
    return new Promise((resolve, reject) => {
      this.#waiting += places;
      this.#backlog[priority].push({ frames, places, settled, priority, resolve, reject });
      this.#startNext();
    });
  }

  #refused(): readonly Outcome[] {
    return [
      {
        ok: false,
        kind: 'domain-error',
        domainErrorKind: 'buffer-full',
        detail: `${String(this.#waiting)} frames already wait for this bus`,
      },
    ];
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
    let unsent = entry.places;
    let open = true;
    try {
      let frames = typeof entry.frames === 'function' ? entry.frames() : entry.frames;
      // Frames given only now have to fit like any others.
      if (this.#waiting - unsent + frames.length > MAX_WAITING) {
        outcomes.push(...this.#refused());
        frames = [];
      }
      this.#waiting += frames.length - unsent;
      unsent = frames.length;
      for (const frame of frames) {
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
      entry.settled?.(outcomes);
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
