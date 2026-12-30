import type { CallOutcome } from '@kapsle/module-sdk';

import type { ModbusExceptionKind } from './modbus-exception-kind.js';

/** The codes of the Modbus application protocol §7; 255 stands for one outside them. */
export const EXCEPTION_CODES: Readonly<Record<ModbusExceptionKind, number>> = {
  'illegal-function': 1,
  'illegal-data-address': 2,
  'illegal-data-value': 3,
  'slave-device-failure': 4,
  acknowledge: 5,
  'slave-device-busy': 6,
  'negative-acknowledge': 7,
  'memory-parity-error': 8,
  'gateway-path-unavailable': 10,
  'gateway-target-device-failed-to-respond': 11,
  'unknown-exception': 255,
};

function kindOf(code: number): ModbusExceptionKind {
  for (const [kind, known] of Object.entries(EXCEPTION_CODES)) {
    if (known === code && isKind(kind)) return kind;
  }
  return 'unknown-exception';
}

function isKind(kind: string): kind is ModbusExceptionKind {
  return Object.hasOwn(EXCEPTION_CODES, kind);
}

/** The outcome of an exception response with this code (11 §5). */
export function exceptionOutcome(
  code: number,
): Extract<CallOutcome<never, ModbusExceptionKind>, { readonly ok: false }> {
  const kind = kindOf(code);
  return {
    ok: false,
    kind: 'domain-error',
    domainErrorKind: kind,
    detail: `Modbus exception ${kind}`,
    info: { code },
  };
}

/** Whether the unit answered: an exception does, unless a gateway says it gave none (11 §4). */
export function isAnswer(outcome: CallOutcome<unknown, ModbusExceptionKind>): boolean {
  if (outcome.ok) return true;
  if (outcome.kind !== 'domain-error') return false;
  return (
    outcome.domainErrorKind !== 'gateway-path-unavailable' &&
    outcome.domainErrorKind !== 'gateway-target-device-failed-to-respond'
  );
}
