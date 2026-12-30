/** The state of a driver as a whole, served on `$health` (05 §3, 09 §3.16). */
export type HealthState = 'ok' | 'degraded' | 'offline';
