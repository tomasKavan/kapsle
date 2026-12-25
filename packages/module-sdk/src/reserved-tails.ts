import { tail, type Tail } from './address.js';
import type { MessageId } from './message-id.js';

/** The tails the messaging layer reserves on every driver (05 §3). */
export const reservedTails: {
  readonly introspect: Tail;
  readonly subscriptions: Tail;
  readonly health: Tail;
  readonly refs: Tail;
  readonly unreachable: Tail;
  /** Exists only while the `CALL` with this id is in flight (05 §7.2). */
  getCallProgress(callId: MessageId): Tail;
} = {
  introspect: tail('$introspect'),
  subscriptions: tail('$subscriptions'),
  health: tail('$health'),
  refs: tail('$refs'),
  unreachable: tail('$unreachable'),
  getCallProgress(callId: MessageId): Tail {
    return tail('$getCallProgress', callId);
  },
};
