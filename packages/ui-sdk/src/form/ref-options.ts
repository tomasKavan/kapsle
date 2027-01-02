import type { Value } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';
import type { SelectOption } from './form-control.js';
import type { RefAnswer } from './ref-source.js';

/** One option of the select of a ref. */
export interface RefOption extends SelectOption {
  readonly path: string | undefined;
  /** The current value, when it is not among the choices. It stays, marked (34-04-04 §4.2). */
  readonly isMissing: boolean;
}

/**
 * The options of the select of a ref.
 *
 * @param answer `undefined`: not here yet. Then, and after a failure, the current value is the only
 *   option and is not marked: nobody knows whether it exists.
 * @param value the current value; `undefined` when nothing is picked
 */
export function refOptions(
  answer: RefAnswer | undefined,
  value: Value | undefined,
): readonly RefOption[] {
  return notImplemented('refOptions', answer, value);
}
