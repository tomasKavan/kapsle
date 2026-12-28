import { driverKit } from '@kapsle/driver-kit';
import type { CallOutcome } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliBusTransaction } from './frame-model.js';

/** Throws what a method or `SET` with a failed frame answers (09 §3.6). */
export function checkSent(
  outcomes: readonly CallOutcome<DaliBusTransaction, DaliBusExceptionKind>[],
): void {
  for (const outcome of outcomes) {
    if (outcome.ok) continue;
    if (outcome.kind === 'domain-error') {
      throw new driverKit.DomainRefusal(outcome.domainErrorKind);
    }
    if (outcome.kind === 'timeout') throw new driverKit.SourceTimeout(outcome.detail);
    throw new driverKit.SourceUnreachable(outcome.detail);
  }
}
