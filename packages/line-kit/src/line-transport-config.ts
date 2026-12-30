/** Which line to open: a serial port or a TCP peer (13 §2). */
export type LineTransportConfig =
  | {
      readonly kind: 'serial';
      readonly path: string;
      readonly baudRate: number;
      readonly dataBits?: 7 | 8;
      readonly stopBits?: 1 | 2;
      readonly parity?: 'none' | 'even' | 'odd';
    }
  | { readonly kind: 'tcp'; readonly host: string; readonly port: number };
