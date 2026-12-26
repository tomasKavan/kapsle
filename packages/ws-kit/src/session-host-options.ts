import type { Limits } from '@kapsle/client';
import type { ApiId, Clock, Logger, MessagingHandle } from '@kapsle/module-sdk';

import type { HostedExtension } from './hosted-extension.js';

/** What a session host is built from. */
export interface SessionHostOptions {
  readonly apiId: ApiId;
  readonly kapsleVersion: string;
  /** The api's: requests are relayed through it, its `links()` are what clients reach (33 §5). */
  readonly messaging: MessagingHandle;
  /** In onion order (33 §7). */
  readonly extensions: readonly HostedExtension[];
  /** A limit left out has its default (33 §11). */
  readonly limits?: Partial<Limits>;
  /** Times the hello and `Session.receive`. */
  readonly clock: Clock;
  readonly log: Logger;
}
