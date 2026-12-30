import type { RateTable } from '@kapsle/modbus-kit';
import { millis } from '@kapsle/module-sdk';

// 15 §5: a fast state block, and a slow one for counters and configuration.
const DEFAULT_RATES = { fast: 200, slow: 5000 };

/** The driver's defaults, overridden by name with the `rates:` of the config (15 §10). */
export function rateTableOf(rates: Readonly<Record<string, number>> | undefined): RateTable {
  return Object.fromEntries(
    Object.entries({ ...DEFAULT_RATES, ...rates }).map(([name, ms]) => [name, millis(ms)]),
  );
}
