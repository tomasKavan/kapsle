import type { Logger } from '@kapsle/module-sdk';

import type { LogMessage } from './log-message.js';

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
  throw new Error('NotImplemented', { cause: [post, options] });
}
