import type { CallOutcome } from '@kapsle/module-sdk';

import type { ModbusExceptionKind } from '../modbus-exception-kind.js';

/** What a failed write answers, by the table of 12 §7. */
export interface WriteFailure {
  readonly kind: 'timeout' | 'unreachable' | 'refused';
  /** Names the exception. */
  readonly detail: string;
}

/** The row of the table of 12 §7 that fits one write, taken alone. */
export function writeFailure(
  outcome: Extract<CallOutcome<unknown, ModbusExceptionKind>, { ok: false }>,
): WriteFailure {
  const name = outcome.kind === 'domain-error' ? outcome.domainErrorKind : outcome.kind;
  const detail = `${name}: ${outcome.detail}`;
  if (
    name === 'timeout' ||
    name === 'gateway-target-device-failed-to-respond' ||
    name === 'acknowledge'
  ) {
    return { kind: 'timeout', detail };
  }
  if (name === 'unreachable' || name === 'gateway-path-unavailable') {
    return { kind: 'unreachable', detail };
  }
  return { kind: 'refused', detail };
}
