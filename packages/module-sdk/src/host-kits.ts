/**
 * The library namespaces the host passes to `driver` and `api` factories: `module-sdk` owns
 * these kinds and imports no library (04 §5.1a).
 */
export interface HostKits {
  /** `{ driverKit, modbus, line }` */
  readonly driver: object;
  /** `{ ws }` */
  readonly api: object;
}
