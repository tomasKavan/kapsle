import type { ResolvedDefinition } from '@kapsle/hw-definitions';
import {
  nominalReadMs,
  t35Ms,
  type ModbusTransportConfig,
  type RateTable,
} from '@kapsle/modbus-kit';
import type { Logger } from '@kapsle/module-sdk';

// 15 §5: the factory default of the master watchdog timeout (research/02 §4.8).
const WATCHDOG_TIMEOUT_MS = 2500;
// 15 §5: 25 % of that timeout (research/08 §6).
const MAX_CYCLE_TIME_MS = WATCHDOG_TIMEOUT_MS * 0.25;
const MAX_BUS_LOAD_PERCENT = 50;

/**
 * Logs what the scans of all units cost the line, and warns over a limit (15 §5). Only
 * `modbus-rtu` has a baud rate, so any other transport logs nothing.
 *
 * @param rates has every rate the definitions name
 */
export function logBusBudget(
  transport: ModbusTransportConfig,
  definitions: readonly ResolvedDefinition[],
  rates: RateTable,
  log: Logger,
): void {
  if (transport.kind !== 'modbus-rtu') return;
  let cycleTimeMs = 0;
  let busLoadPercent = 0;
  for (const block of definitions.flatMap(({ blocks }) => blocks)) {
    const period = rates[block.rate];
    if (period === undefined) throw new Error(`block "${block.id}": unknown rate "${block.rate}"`);
    const cost = nominalReadMs(transport, block) + t35Ms(transport);
    cycleTimeMs += cost;
    busLoadPercent += (100 * cost) / period;
  }
  log.info('bus budget of the line', { cycleTimeMs, busLoadPercent });

  const guarded = definitions.some(({ features }) =>
    features.some(({ kind }) => kind === 'unipi.sectionWatchdog'),
  );
  if (guarded && cycleTimeMs > MAX_CYCLE_TIME_MS) {
    log.warn('the cycle time may starve the master watchdog of a unit', {
      cycleTimeMs,
      limitMs: MAX_CYCLE_TIME_MS,
    });
  }
  if (busLoadPercent > MAX_BUS_LOAD_PERCENT) {
    log.warn('scans take too much of the bus', {
      busLoadPercent,
      limitPercent: MAX_BUS_LOAD_PERCENT,
    });
  }
}
