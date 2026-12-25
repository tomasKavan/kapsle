import type { Tail } from './address.js';
import type { DeviceRef, KindEntry } from './driver-kit-introspection.js';
import { followIntrospection } from './follow-introspection.js';
import { isDriverKitChange, isDriverKitIntrospection } from './introspection-guards.js';
import type { IntrospectionSource } from './introspection-source.js';
import type { IntrospectAnswer } from './introspection.js';
import { toValue } from './to-value.js';

/**
 * Runs `check` on the device at `tail` whenever the driver's table changes it (09 §6).
 * The result is false while `$unreachable` lists `tail`, whatever `check` says.
 * `onResult` gets the first result once both the table and the list have answered,
 * then only a result that differs from the last one.
 * Returns the function that unsubscribes.
 */
export function watchDevice(
  source: IntrospectionSource,
  tail: Tail,
  check: (ref: DeviceRef | null, kind: KindEntry | undefined) => boolean,
  onResult: (ok: boolean) => void,
): () => void {
  let ref: DeviceRef | null = null;
  let kind: KindEntry | undefined;
  /** What `check` said last; undefined until the table has answered. */
  let checked: boolean | undefined;
  /** Whether `tail` is listed; undefined until the list has answered. */
  let listed: boolean | undefined;
  let result: boolean | undefined;
  /** Counts the answers about `tail`: a `get` overtaken by one is dropped. */
  let touched = 0;
  let stopped = false;

  const report = (): void => {
    if (stopped || checked === undefined || listed === undefined) return;
    const ok = checked && !listed;
    if (ok === result) return;
    result = ok;
    onResult(ok);
  };

  const run = (nextRef: DeviceRef | null, nextKind: KindEntry | undefined): void => {
    ref = nextRef;
    kind = nextKind;
    checked = check(ref, kind);
    report();
  };

  // An answer that is no driver-kit table has no device at `tail`.
  const full = (answer: IntrospectAnswer): void => {
    const body = toValue(answer);
    if (!isDriverKitIntrospection(body)) {
      run(null, undefined);
      return;
    }
    const found = body.devices.find((device) => device.tail === tail) ?? null;
    run(found, found === null ? undefined : body.kinds[found.kind]);
  };

  const refetch = async (): Promise<void> => {
    const at = touched;
    let answer: IntrospectAnswer;
    try {
      answer = await source.get();
    } catch {
      // The last result stands until another answer names `tail`.
      return;
    }
    if (!stopped && at === touched) full(answer);
  };

  const onAnswer = (answer: IntrospectAnswer): void => {
    if (answer.form === 'full') {
      touched += 1;
      full(answer);
      return;
    }
    const body = toValue(answer);
    // A change that can't be read may name `tail`: only a `full` can tell.
    if (!isDriverKitChange(body)) {
      touched += 1;
      void refetch();
      return;
    }
    if (!Object.hasOwn(body.devices, tail)) return;
    touched += 1;
    const next = body.devices[tail] ?? null;
    if (next === null) {
      run(null, undefined);
      return;
    }
    const carried =
      body.kinds !== undefined && Object.hasOwn(body.kinds, next.kind)
        ? body.kinds[next.kind]
        : undefined;
    const nextKind = carried ?? (ref?.kind === next.kind ? kind : undefined);
    if (nextKind === undefined) void refetch();
    else run(next, nextKind);
  };

  const unfollow = followIntrospection(source, onAnswer);

  const unwatchList = source.watchUnreachable((tails) => {
    listed = tails.includes(tail);
    report();
  });

  return () => {
    stopped = true;
    unfollow();
    unwatchList();
  };
}
