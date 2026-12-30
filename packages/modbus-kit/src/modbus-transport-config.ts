/** Where a transport's requests go (11 §4). */
export type ModbusTransportConfig =
  | {
      readonly kind: 'modbus-tcp';
      readonly host: string;
      readonly port: number;
      readonly timeoutMs?: number;
      readonly maxFailures?: number;
      readonly probeMs?: number;
    }
  | {
      readonly kind: 'modbus-rtu';
      readonly path: string;
      readonly baudRate: number;
      readonly dataBits?: 7 | 8;
      readonly stopBits?: 1 | 2;
      readonly parity?: 'none' | 'even' | 'odd';
      readonly timeoutMs?: number;
      readonly maxFailures?: number;
      readonly probeMs?: number;
    }
  /** The `MODBUS_RAW` of another instance (11 §6). The breaker is the wire owner's. */
  | { readonly kind: 'modbus-relay'; readonly driverId: string }
  /** The same on another kapsle; `url` is its WS API (11 §4.1). */
  | {
      readonly kind: 'modbus-remote';
      readonly url: string;
      readonly driverId: string;
      readonly timeoutMs?: number;
    };
