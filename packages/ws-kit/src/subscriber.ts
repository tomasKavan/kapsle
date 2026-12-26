import type { WireEvent } from '@kapsle/client';
import type { Logger } from '@kapsle/module-sdk';

import type { CallsInFlight } from './calls-in-flight.js';
import type { SessionUploads } from './create-uploads.js';
import type { HostedExtension } from './hosted-extension.js';
import type { Outbox } from './outbox.js';
import type { Session } from './session.js';

/** One open session, as the subscriptions see it. */
export class Subscriber {
  /** The key of the subscription behind each address the client asked for. */
  readonly held: Map<string, string> = new Map();
  readonly calls: CallsInFlight = new Map();
  /** The session has ended: nothing is added after the cleanup. */
  closed = false;

  constructor(
    readonly session: Session,
    private readonly outbox: Outbox,
    private readonly extensions: readonly HostedExtension[],
    private readonly log: Logger,
    /** Absent: the api takes no uploads. */
    readonly uploads: SessionUploads | undefined,
  ) {}

  /** Sends an event through the `onPush` hooks, in reverse list order (33 §7). */
  send(event: WireEvent): void {
    let push = event;
    for (const { id, extension } of this.extensions.toReversed()) {
      try {
        const next = extension.onPush?.(this.session, push);
        if (next === null) return;
        push = next ?? push;
      } catch (error) {
        this.log.error('onPush failed', error, { extension: id });
        return;
      }
    }
    try {
      this.outbox.push(push);
    } catch (error) {
      // a hook can leave an event that is no JSON
      this.log.error('no event sent', error, { address: push.address });
    }
  }
}
