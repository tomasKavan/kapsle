import type { UnresolvedDefinition } from '@kapsle/hw-definitions';

import type { ModbusTransport } from '../modbus-transport.js';
import type { HandshakeResult } from './handshake-result.js';

/** Checks that the unit is what the definition says (12 §10). */
export type HandshakeFn = (
  tx: ModbusTransport,
  unitId: number,
  def: UnresolvedDefinition,
) => Promise<HandshakeResult>;
