import type { Value } from '@kapsle/client';
import type { Placement } from './placement.js';

/**
 * One entry under `drivers:` or `apis:`: the body and the head of 02 §7 step 3. An intersection,
 * so it compiles without `exactOptionalPropertyTypes` (basics/01 §3.1).
 */
export type Entry = Record<string, Value> & {
  type: string;
  run?: Placement;
  drivers?: readonly string[];
};
