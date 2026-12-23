import type { Brand } from './brand.js';
import { driverId as toDriverId, type DriverId } from './driver-id.js';

/** The part of an address after the colon: a driver's own namespace, never valid outside it. */
export type Tail = Brand<string, 'Tail'>;

/** `driverId:tail`, the tail opaque past the colon (05 §3). */
export type Address = Brand<string, 'Address'>;

// A tail is opaque here: only its driver knows its grammar (05 §3).
function isTail(value: string): value is Tail {
  return typeof value === 'string';
}

function isAddress(value: string): value is Address {
  return value.includes(':');
}

function toTail(value: string): Tail {
  if (!isTail(value)) throw new RangeError('not a tail');
  return value;
}

/** Joins segments with `.`. */
export function tail(...segments: string[]): Tail {
  return toTail(segments.join('.'));
}

/** A sub-tail of `base`. */
export function extendTail(base: Tail, ...segments: string[]): Tail {
  return tail(base, ...segments);
}

/** The one place the `:` is inserted. */
export function address(driverId: DriverId, tail: Tail): Address {
  const value = `${driverId}:${tail}`;
  if (!isAddress(value)) throw new RangeError(`not an address: ${value}`);
  return value;
}

function isHandlerAddress(value: string): value is Address {
  return typeof value === 'string';
}

/** The tail alone, typed as the `address` a handler sees (05 §4). Not exported by the package. */
export function handlerAddress(tail: Tail): Address {
  const value: string = tail;
  if (!isHandlerAddress(value)) throw new RangeError('not an address');
  return value;
}

/** The inverse of `address`: splits at the first `:`. */
export function parseAddress(address: Address): { driverId: DriverId; tail: Tail } {
  const colon = address.indexOf(':');
  return {
    driverId: toDriverId(address.slice(0, colon)),
    tail: toTail(address.slice(colon + 1)),
  };
}
