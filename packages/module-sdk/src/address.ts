import type { Brand } from './brand.js';
import type { DriverId } from './driver-id.js';
import { notImplemented } from './not-implemented.js';

/** The part of an address after the colon: a driver's own namespace, never valid outside it. */
export type Tail = Brand<string, 'Tail'>;

/** `driverId:tail`, the tail opaque past the colon (05 §3). */
export type Address = Brand<string, 'Address'>;

/** Joins segments with `.`. */
export function tail(...segments: string[]): Tail {
  return notImplemented(segments);
}

/** A sub-tail of `base`. */
export function extendTail(base: Tail, ...segments: string[]): Tail {
  return notImplemented(base, segments);
}

/** The one place the `:` is inserted. */
export function address(driverId: DriverId, tail: Tail): Address {
  return notImplemented(driverId, tail);
}

/** The inverse of `address`: splits at the first `:`. */
export function parseAddress(address: Address): { driverId: DriverId; tail: Tail } {
  return notImplemented(address);
}
