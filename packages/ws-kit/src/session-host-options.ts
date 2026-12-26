import type { Limits } from '@kapsle/client';
import type { ApiId, Clock, Logger, MessagingHandle } from '@kapsle/module-sdk';

import type { ExtensionContexts } from './extension-contexts.js';
import type { HostedExtension } from './hosted-extension.js';

/** What a session host is built from. */
export interface SessionHostOptions {
  readonly apiId: ApiId;
  readonly kapsleVersion: string;
  /** The api's: requests are relayed through it, its `links()` are what clients reach (33 §5). */
  readonly messaging: MessagingHandle;
  /** In onion order (33 §7). */
  readonly extensions: readonly HostedExtension[];
  /** What created the `extensions` that have a context; needed to serve their contexts. */
  readonly contexts?: ExtensionContexts;
  /** A limit left out has its default (33 §11). */
  readonly limits?: Partial<Limits>;
  /** Above this many buffered bytes events wait, one per address; default 1 MiB (33 §6.3). */
  readonly highWaterBytes?: number;
  /** This long above `highWaterBytes` closes with 4429; default 30 000 (33 §11). */
  readonly stallMs?: number;
  /** Times the hello, `Session.receive` and `stallMs`. */
  readonly clock: Clock;
  readonly log: Logger;
}
