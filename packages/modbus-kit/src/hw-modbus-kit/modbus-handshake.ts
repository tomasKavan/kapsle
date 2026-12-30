import type { PluginMeta } from '@kapsle/module-sdk';

import type { HandshakeFn } from './handshake-fn.js';

/** A `modbus-handshake` plugin (12 §10). */
export interface ModbusHandshake {
  /** The plugin's id, as a definition's `handshake:` names it. */
  readonly name: string;
  /** Absent: the name is the label. */
  readonly meta?: PluginMeta;
  readonly run: HandshakeFn;
}
