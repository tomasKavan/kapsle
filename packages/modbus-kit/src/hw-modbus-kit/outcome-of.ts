import { RejectedPayload } from '@kapsle/driver-kit';
import type { CallOutcome } from '@kapsle/module-sdk';

import type { ModbusExceptionKind } from '../modbus-exception-kind.js';
import { writeFailure } from './write-failure.js';

/** `WireBindCtx.outcomeOf()` (12 §8). */
export function outcomeOf(write: CallOutcome<unknown, ModbusExceptionKind>): CallOutcome<void> {
  if (write.ok) return { ok: true, result: undefined };
  const { kind, detail } = writeFailure(write);
  if (kind === 'refused') throw new RejectedPayload(detail);
  return { ok: false, kind, detail };
}
