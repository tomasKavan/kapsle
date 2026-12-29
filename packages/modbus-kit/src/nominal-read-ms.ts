import type { ResolvedBlock } from '@kapsle/hw-definitions';
import type { Millis } from '@kapsle/module-sdk';

import type { ModbusTransportConfig } from './modbus-transport-config.js';
import { readBytes } from './read-bytes.js';
import { wireMs } from './wire-ms.js';

/**
 * The nominal time of the read of one block (11 §4): the bytes of the request and of its
 * normal reply on the wire, without t3.5. The `timeoutMs` of the config does not change it.
 *
 * @param block `type` picks registers or bits; `count` is how many are read
 */
export function nominalReadMs(
  config: Extract<ModbusTransportConfig, { kind: 'modbus-rtu' }>,
  block: Pick<ResolvedBlock, 'type' | 'count'>,
): Millis {
  return wireMs(config, readBytes(block.type, block.count));
}
