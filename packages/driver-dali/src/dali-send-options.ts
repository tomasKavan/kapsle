import type { Deadline } from '@kapsle/module-sdk';

import type { DaliPriority } from './dali-priority.js';

/** Options of `DaliController.send` (18 §3). */
export interface DaliSendOptions {
  readonly deadline?: Deadline;
  /** Only matters when `queue.priorities` is true. */
  readonly priority?: DaliPriority;
  /** The next `send` belongs to this frame: nothing from any master goes in between. */
  readonly more?: boolean;
}
