import type { Value } from '@kapsle/client';
import type { Placement } from './placement.js';

/** One entry under `drivers:` or `apis:`: the head and the body of 02 §7 step 3. */
export type Entry = {
  type: string;
  run?: Placement;
  drivers?: readonly string[];
  [body: string]: Value;
};
