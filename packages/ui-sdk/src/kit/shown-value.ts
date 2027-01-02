import type { Value } from '@kapsle/client';

import { isEqualValue } from '../is-equal-value.js';

/** A value as it was read. */
export interface ReadValue {
  /** `null` and `undefined`: no value yet. */
  readonly value: Value | undefined;
  readonly unit?: string | undefined;
  /** Older than it should be. */
  readonly stale?: boolean | undefined;
}

/** What a value cell shows. An unknown value has no unit and is never stale. */
export type ShownValue =
  | { readonly kind: 'unknown'; readonly text: '—' }
  | {
      readonly kind: 'known';
      readonly text: string;
      readonly unit: string | undefined;
      readonly stale: boolean;
    };

/** Whether there is a value: `null` is "no value yet", as `undefined` is. */
const isKnown = (value: Value | undefined): boolean => value !== undefined && value !== null;

/** What to show of a value (34-02-02 §9.4). `0` and `false` are values; an object is JSON. */
export function shownValue(read: ReadValue): ShownValue {
  const { value, unit, stale = false } = read;
  if (!isKnown(value)) return { kind: 'unknown', text: '—' };
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return { kind: 'known', text, unit, stale };
}

/** Whether a value cell flashes: both are known and they differ. So the first value does not. */
export function isFlash(before: Value | undefined, now: Value | undefined): boolean {
  return isKnown(before) && isKnown(now) && !isEqualValue(before, now);
}
