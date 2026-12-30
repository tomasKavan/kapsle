import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import {
  createHwModbusKit,
  type BoundDefinition,
  type createModbusTransport,
  type HwModbusKit,
  type ModbusTransport,
} from '@kapsle/modbus-kit';
import type { InstanceContext, ModuleInstance } from '@kapsle/module-sdk';

import { logBusBudget } from './bus-budget.js';
import { loadUnit, type LoadedUnit } from './load-unit.js';
import type { ModbusIoConfig } from './modbus-io-config.js';
import { rateTableOf } from './rate-table-of.js';
import { retryHandshake } from './retry-handshake.js';

interface Unit extends LoadedUnit {
  readonly bound: BoundDefinition;
}

/** A running `modbus-io` line: one transport and every configured unit on it (15). */
export class ModbusIoDriver implements ModuleInstance<ModbusIoConfig> {
  readonly #ctx: InstanceContext;
  readonly #kit: DriverKit;
  readonly #createTransport: typeof createModbusTransport;
  readonly #stopped = new AbortController();
  #line:
    | { readonly tx: ModbusTransport; readonly hw: HwModbusKit; readonly units: readonly Unit[] }
    | undefined;

  constructor(ctx: InstanceContext, createTransport: typeof createModbusTransport) {
    this.#ctx = ctx;
    this.#kit = driverKit.create(ctx);
    this.#createTransport = createTransport;
  }

  /** Everything that can be fatal comes before `open()` (15 §9). */
  async configure({ transport, rates, devices }: ModbusIoConfig): Promise<void> {
    const tx = this.#createTransport(transport, this.#ctx);
    const hw = createHwModbusKit(this.#kit, tx, this.#ctx);
    const loaded: LoadedUnit[] = [];
    for (const device of devices) loaded.push(await loadUnit(device, hw, this.#ctx));

    const table = rateTableOf(rates);
    const units = loaded.map((each): Unit => {
      const label = { en: `Unit ${String(each.unit)} · ${each.definition.name}` };
      hw.bindTypeInfo(each.unit, each.definition, label);
      return { ...each, bound: hw.bindDefinition(each.unit, each.resolved, table, label) };
    });
    logBusBudget(
      transport,
      loaded.map(({ resolved }) => resolved),
      table,
      this.#ctx.log,
    );

    this.#line = { tx, hw, units };
    await tx.open();
  }

  start(): Promise<void> {
    const line = this.#line;
    if (line === undefined) throw new Error('start() before configure()');
    this.#kit.attach();
    for (const unit of line.units) void this.#run(line.hw, unit);
    return Promise.resolve();
  }

  /** Scans and retries end in `stop()`: no work of its own to drain. */
  drain(): Promise<void> {
    return Promise.resolve();
  }

  async stop(): Promise<void> {
    this.#stopped.abort();
    for (const { bound } of this.#line?.units ?? []) bound.unbind();
    await this.#line?.tx.close();
  }

  async #run(hw: HwModbusKit, { unit, definition, bound }: Unit): Promise<void> {
    const ready = await retryHandshake(
      () => hw.handshake(unit, definition),
      this.#ctx.clock,
      this.#ctx.log.child({ unit }),
      this.#stopped.signal,
    );
    if (ready) bound.markReady();
  }
}
