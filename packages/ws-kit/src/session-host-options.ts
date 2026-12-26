import type { Limits } from '@kapsle/client';
import type { ApiId, Clock, Logger } from '@kapsle/module-sdk';

import type { HostedExtension } from './hosted-extension.js';

/** What a session host is built from. */
export interface SessionHostOptions {
  readonly apiId: ApiId;
  readonly kapsleVersion: string;
  /** In onion order (33 §7). */
  readonly extensions: readonly HostedExtension[];
  /** A limit left out has its default (33 §11). */
  readonly limits?: Partial<Limits>;
  /** Times the hello and `Session.receive`. */
  readonly clock: Clock;
  readonly log: Logger;
}
