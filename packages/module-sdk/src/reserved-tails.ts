import type { Tail } from './address.js';
import type { MessageId } from './message-id.js';
import { notImplemented } from './not-implemented.js';

/** The tails the messaging layer reserves on every driver (05 §3). */
export const reservedTails: {
  readonly introspect: Tail;
  readonly subscriptions: Tail;
  readonly health: Tail;
  readonly refs: Tail;
  /** Exists only while the `CALL` with this id is in flight (05 §7.2). */
  getCallProgress(callId: MessageId): Tail;
} = {
  get introspect(): Tail {
    return notImplemented();
  },
  get subscriptions(): Tail {
    return notImplemented();
  },
  get health(): Tail {
    return notImplemented();
  },
  get refs(): Tail {
    return notImplemented();
  },
  getCallProgress(callId: MessageId): Tail {
    return notImplemented(callId);
  },
};
