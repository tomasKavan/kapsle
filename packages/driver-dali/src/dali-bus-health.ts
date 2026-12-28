/** The state of one DALI bus (18 §3). */
export interface DaliBusHealth {
  state: 'unknown' | 'probing' | 'online' | 'degraded' | 'offline';
  detail?:
    | 'short-circuit'
    | 'mains-voltage'
    | 'unsuitable-power-supply'
    | 'buffer-full'
    | 'checksum-error'
    | 'invalid-command';
  /** From the injected clock (18 §5). */
  lastGoodAt: Date | null;
}
