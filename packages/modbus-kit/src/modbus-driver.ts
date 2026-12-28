import type { DriverKit } from '@kapsle/driver-kit';
import type { InstanceContext, ModuleInstance } from '@kapsle/module-sdk';

import type { ModbusDriverConfig } from './modbus-driver-config.js';
import type { ModbusLib } from './modbus-lib.js';

/** A running Raw Relay Driver: one transport, bound raw as `MODBUS_RAW` at `raw` (11 §6). */
export class ModbusDriver implements ModuleInstance<ModbusDriverConfig> {
  readonly ctx: InstanceContext;
  readonly kit: DriverKit;
  readonly modbus: ModbusLib;

  constructor(ctx: InstanceContext, kit: DriverKit, modbus: ModbusLib) {
    this.ctx = ctx;
    this.kit = kit;
    this.modbus = modbus;
  }

  configure(config: ModbusDriverConfig): Promise<void> {
    // TODO(#459): 11 §6.
    throw new Error(`NotImplemented: ModbusDriver.configure, ${config.transport.kind}`);
  }

  start(): Promise<void> {
    // TODO(#459): 11 §6.
    throw new Error('NotImplemented: ModbusDriver.start');
  }

  drain(): Promise<void> {
    // TODO(#459): 11 §6.
    throw new Error('NotImplemented: ModbusDriver.drain');
  }

  stop(): Promise<void> {
    // TODO(#459): 11 §6.
    throw new Error('NotImplemented: ModbusDriver.stop');
  }
}
