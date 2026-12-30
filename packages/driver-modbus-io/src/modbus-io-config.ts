import type { ModbusTransportConfig } from '@kapsle/modbus-kit';

/** The body of a `modbus-io` entry (15 §2). One instance is one line. */
export interface ModbusIoConfig {
  readonly transport: ModbusTransportConfig;
  /** Rate name → period in ms; overrides the driver's own defaults by name (15 §5). */
  readonly rates?: Readonly<Record<string, number>> | undefined;
  /** The units of the line, each `unit` once. May be empty. */
  readonly devices: readonly { readonly unit: number; readonly definition: string }[];
}
