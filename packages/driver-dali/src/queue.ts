import type { CallOutcome } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliController } from './dali-controller.js';
import type { DaliPriority } from './dali-priority.js';
import type { DaliBusTransaction, DaliFrame } from './frame-model.js';

/** The queue of one bus: every sender goes through it (18 §3.1). */
export class DaliQueue {
  readonly #controller: DaliController;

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
    frames: readonly DaliFrame[],
    priority: DaliPriority,
  ): Promise<readonly CallOutcome<DaliBusTransaction, DaliBusExceptionKind>[]> {
    const depth = this.#controller.queue?.depth ?? 1;
    throw new Error(
      `NotImplemented: DaliQueue.run ${String(frames.length)} ${priority} ${String(depth)}`,
    );
  }
}
