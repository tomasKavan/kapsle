import type { DriverKit } from '@kapsle/driver-kit';
import { tail } from '@kapsle/module-sdk';
import type { InstanceContext, ModuleInstance } from '@kapsle/module-sdk';

import type { ModbusDriverConfig } from './modbus-driver-config.js';
import type { ModbusLib } from './modbus-lib.js';
import { MODBUS_RAW } from './modbus-raw.js';
import type { ModbusTransport } from './modbus-transport.js';

/** A running Raw Relay Driver: one transport, bound raw as `MODBUS_RAW` at `raw` (11 §6). */
export class ModbusDriver implements ModuleInstance<ModbusDriverConfig> {
  readonly #ctx: InstanceContext;
  readonly #kit: DriverKit;
  readonly #modbus: ModbusLib;
  #transport: ModbusTransport | undefined;

  constructor(ctx: InstanceContext, kit: DriverKit, modbus: ModbusLib) {
    this.#ctx = ctx;
    this.#kit = kit;
    this.#modbus = modbus;
  }

  async configure(config: ModbusDriverConfig): Promise<void> {
    this.#transport = this.#modbus.createModbusTransport(config.transport, this.#ctx);
    await this.#transport.open();
  }

  start(): Promise<void> {
    const t = this.#transport;
    if (t === undefined) throw new Error('start() before configure()');
    this.#kit.bindDevice(tail('raw'), MODBUS_RAW, {
      readCoils: { onCall: (a, req) => t.readCoils({ ...a, deadline: req.deadline }) },
      readDiscreteInputs: {
        onCall: (a, req) => t.readDiscreteInputs({ ...a, deadline: req.deadline }),
      },
      readHoldingRegisters: {
        onCall: (a, req) => t.readHoldingRegisters({ ...a, deadline: req.deadline }),
      },
      readInputRegisters: {
        onCall: (a, req) => t.readInputRegisters({ ...a, deadline: req.deadline }),
      },
      writeSingleCoil: {
        onCall: (a, req) => t.writeSingleCoil({ ...a, deadline: req.deadline }),
      },
      writeSingleRegister: {
        onCall: (a, req) => t.writeSingleRegister({ ...a, deadline: req.deadline }),
      },
      writeMultipleCoils: {
        onCall: (a, req) =>
          t.writeMultipleCoils({ ...a, values: [...a.values], deadline: req.deadline }),
      },
      writeMultipleRegisters: {
        onCall: (a, req) =>
          t.writeMultipleRegisters({ ...a, values: [...a.values], deadline: req.deadline }),
      },
      updateRegister: {
        onCall: (a, req) => t.updateRegister({ ...a, deadline: req.deadline }),
      },
      health: {
        onCall: ({ unitId }) => {
          const { state, consecutiveFailures, lastSuccessAt } = t.health(unitId);
          const result = { state, consecutiveFailures, lastSuccessAt: lastSuccessAt ?? undefined };
          return Promise.resolve({ ok: true, result });
        },
      },
    });
    this.#kit.attach();
    return Promise.resolve();
  }

  /** No scan loop of its own: nothing to drain. */
  drain(): Promise<void> {
    return Promise.resolve();
  }

  async stop(): Promise<void> {
    await this.#transport?.close();
  }
}
