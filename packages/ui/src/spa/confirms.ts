import type { ConfirmRequest } from '@kapsle/ui-sdk';
import { shallowRef, type ShallowRef } from 'vue';

import { notImplemented } from './not-implemented.js';
import type { Shell } from './shell.js';

/** A question of `host.confirm` the user has not answered. */
export interface OpenConfirm {
  readonly id: number;
  readonly request: ConfirmRequest;
}

/** The questions of `host.confirm`, shown one after the other (34-02-03 §5). */
export interface Confirms {
  /** The one shown now: the oldest. The others wait. */
  readonly current: Readonly<ShallowRef<OpenConfirm | undefined>>;
  readonly confirm: Shell['confirm'];
  /**
   * The user answers; closing the question is `false`. Does nothing unless `id` is the current one,
   * so a second click does not answer the next question.
   */
  answer(id: number, agreed: boolean): void;
}

export function createConfirms(): Confirms {
  return {
    current: shallowRef(),
    confirm: (request) => notImplemented('confirm', request),
    answer: (id, agreed) => notImplemented('answer', id, agreed),
  };
}
