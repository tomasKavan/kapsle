import type { Limits } from '@kapsle/client';
import type { ApiId, CalendarClock, Clock, Logger, MessagingHandle } from '@kapsle/module-sdk';

import type { ExtensionContexts } from './extension-contexts.js';
import type { HostedExtension } from './hosted-extension.js';
import type { UploadOptions } from './upload-options.js';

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
  /** Absent: the api takes no uploads (33 §9). */
  readonly upload?: UploadOptions;
  /** For the `exp` of an upload's ref; default the system's. */
  readonly calendar?: CalendarClock;
  /** Times the hello, `Session.receive`, `stallMs` and the expiry of uploads. */
  readonly clock: Clock;
  readonly log: Logger;
}
