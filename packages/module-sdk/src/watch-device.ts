import type { Tail } from './address.js';
import type { DeviceRef, KindEntry } from './driver-kit-introspection.js';
import type { IntrospectionSource } from './introspection-source.js';

/**
 * Runs `check` on the device at `tail` whenever the driver's table changes it (09 §6).
 * `onResult` gets the first result, then only a result that differs from the last one.
 * Returns the function that unsubscribes.
 */
export function watchDevice(
  source: IntrospectionSource,
  tail: Tail,
  check: (ref: DeviceRef | null, kind: KindEntry | undefined) => boolean,
  onResult: (ok: boolean) => void,
): () => void {
  throw new Error('NotImplemented', { cause: [source, tail, check, onResult] });
}
