import type { LineTransport } from '@kapsle/line-kit';
import type { ModbusTransport } from '@kapsle/modbus-kit';
import type { Clock, Configurable, Logger } from '@kapsle/module-sdk';

import type { DaliController } from './dali-controller.js';

/** What a `dali-controller` plugin exports (18 §3). */
export interface DaliControllerFactory<Config> extends Configurable<Config> {
  /** The plugin's id. */
  readonly ctrlKind: string;
  readonly acceptsTransport: readonly ('line' | 'modbus')[];
  /** One controller per bus of this transport, keyed by the controller's own `busIndex`. */
  create(
    transport: LineTransport | ModbusTransport,
    config: Config,
    deps: { clock: Clock; log: Logger },
  ): ReadonlyMap<number, DaliController>;
}
