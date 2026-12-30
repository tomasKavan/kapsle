import type { LineTransportConfig } from '@kapsle/line-kit';
import type { ModbusTransportConfig } from '@kapsle/modbus-kit';
import type { PluginRef } from '@kapsle/module-sdk';

/** What the buses hang on (18 §4). */
export type DaliTransportConfig =
  | { readonly kind: 'line'; readonly line: LineTransportConfig }
  | { readonly kind: 'modbus'; readonly modbus: ModbusTransportConfig };

/** The config of a `dali` driver (18 §2). */
export interface DaliConfig {
  /** A `dali-controller` plugin and its own config. */
  readonly ctrl: PluginRef;
  readonly transport: DaliTransportConfig;
}
