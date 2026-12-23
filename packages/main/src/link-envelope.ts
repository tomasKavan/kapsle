import type { Event, Millis, Request, Response } from '@kapsle/module-sdk';

/**
 * A `Request` as it crosses a link. `deadline` is the time left when it was sent; the receiver
 * rebuilds its own `Deadline` from it (07 §6.3).
 */
export type WireRequest = Omit<Request, 'deadline'> & { readonly deadline: Millis };

/** What one frame carries after the hello. */
export type LinkEnvelope = WireRequest | Response | Event;
