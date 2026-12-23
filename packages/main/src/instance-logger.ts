import type { Logger } from '@kapsle/module-sdk';
import { configure } from 'safe-stable-stringify';

import type { LogMessage } from './log-message.js';
import { createScopedLogger, type EmitLog } from './scoped-logger.js';

/**
 * Sends one message towards `main`. A returned promise is the backpressure: the next message is
 * posted only when it settles.
 */
export type PostLogMessage = (message: LogMessage) => void | Promise<void>;

/** Options of `createInstanceLogger`. */
export interface InstanceLoggerOptions {
  /**
   * How many messages may wait behind the post in flight, shared by a logger and its children.
   * When full, the oldest is dropped. Default 1000.
   */
  readonly queueLimit?: number;
}

const DEFAULT_QUEUE_LIMIT = 1000; // PostLogMessage queue bound, see InstanceLoggerOptions

const stringify = configure({ deterministic: false });

/** A JSON copy, so that cycles, bigints and functions cannot break `structuredClone`. */
function toPlain(record: Record<string, unknown>): Record<string, unknown> {
  const copy: unknown = JSON.parse(stringify(record));
  return typeof copy === 'object' && copy !== null ? { ...copy } : {};
}

/**
 * The `Logger` of an instance (07 §3.2). It only posts messages: no call blocks, waits or throws.
 *
 * A message is lost when it is dropped from a full queue, or its post throws or rejects. The loss
 * is counted (02 §2.3), and one `warn` message with the field `dropped` is posted before the next
 * waiting or new message.
 */
export function createInstanceLogger(
  post: PostLogMessage,
  options?: InstanceLoggerOptions,
): Logger {
  const queueLimit = options?.queueLimit ?? DEFAULT_QUEUE_LIMIT;
  const waiting: LogMessage[] = [];
  let lost = 0;
  let posting = false;
  // One try per message: a failing warning must not hold back the queue.
  let warned = false;

  // A loop, so that a synchronous post never recurses.
  const drain = (): void => {
    for (let next = waiting[0]; next !== undefined; next = waiting[0]) {
      let message = next;
      let carried = 1; // how many lost messages a failed post of `message` stands for
      if (lost > 0 && !warned) {
        message = { level: 'warn', msg: 'log lines lost', fields: { dropped: lost } };
        carried = lost;
        lost = 0;
        warned = true;
      } else {
        waiting.shift();
        warned = false;
      }
      try {
        const result = post(message);
        if (result instanceof Promise) {
          void result.then(drain, () => {
            lost += carried;
            drain();
          });
          return;
        }
      } catch {
        lost += carried;
      }
    }
    posting = false;
  };

  const emit: EmitLog = (level, msg, fields, err) => {
    let message: LogMessage;
    try {
      message = {
        level,
        msg,
        fields: toPlain(fields),
        ...(err === undefined ? {} : { err: toPlain(err) }),
      };
    } catch {
      // A `toJSON` or getter of the caller's values threw.
      lost += 1;
      return;
    }
    waiting.push(message);
    if (!posting) {
      posting = true;
      drain();
    } else if (waiting.length > queueLimit) {
      waiting.shift();
      lost += 1;
    }
  };

  return createScopedLogger(emit);
}
