import { computed, type ComputedRef } from 'vue';

import { isEqualValue } from '../is-equal-value.js';

/** Data of a caller that may make a new object on each render: it changes only when it differs. */
export function useStable<T>(read: () => T): ComputedRef<T> {
  return computed<T>((before) => {
    const now = read();
    return before !== undefined && isEqualValue(before, now) ? before : now;
  });
}
