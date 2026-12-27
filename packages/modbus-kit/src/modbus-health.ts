/** Breaker state of one unit, or of the whole line (11 §4). */
export interface ModbusHealth {
  readonly state: 'unknown' | 'probing' | 'online' | 'degraded' | 'offline';
  readonly consecutiveFailures: number;
  /** Calendar time: health crosses processes and nodes. */
  readonly lastSuccessAt: Date | null;
}
