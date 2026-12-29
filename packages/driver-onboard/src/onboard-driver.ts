import { readFile } from 'node:fs/promises';

import type { DriverKit, DriverKitLib } from '@kapsle/driver-kit';
import type { ResolvedDefinition, UnresolvedDefinition } from '@kapsle/hw-definitions';
import type {
  BoundDefinition,
  HwModbusKit,
  ModbusLib,
  ModbusTransport,
  ModbusTransportConfig,
  RateTable,
} from '@kapsle/modbus-kit';
import type { InstanceContext, ModuleInstance } from '@kapsle/module-sdk';

import type { OnboardConfig } from './onboard-config.js';
import { readAutogenFile } from './read-autogen-file.js';

/** 14 §8. */
const DEFAULT_RATES = { fast: 100, medium: 500, slow: 5000 };
/** 14 §6. */
const RETRY_MS = 5000;

interface Unit {
  readonly unitId: number;
  /** As loaded: what the handshake and `typeInfo` take. */
  readonly def: UnresolvedDefinition;
  readonly resolved: ResolvedDefinition;
}

interface Bound extends Unit {
  readonly binding: BoundDefinition;
}

/** A running `onboard` driver: one transport, one handshake loop per unit (14). */
export class OnboardDriver implements ModuleInstance<OnboardConfig> {
  readonly #ctx: InstanceContext;
  readonly #lib: DriverKitLib;
  readonly #modbus: ModbusLib;
  readonly #stopped = new AbortController();
  #kit: DriverKit | undefined;
  #hw: HwModbusKit | undefined;
  #transport: ModbusTransport | undefined;
  #units: readonly Bound[] = [];

  constructor(ctx: InstanceContext, lib: DriverKitLib, modbus: ModbusLib) {
    this.#ctx = ctx;
    this.#lib = lib;
    this.#modbus = modbus;
  }

  async configure(config: OnboardConfig): Promise<void> {
    const { transport, devices } =
      config.source === 'manual' ? config : await readAutogenFile(this.#ctx.configDir);
    const kit = this.#lib.create(this.#ctx);
    const tx = this.#modbus.createModbusTransport(transportOf(transport), this.#ctx);
    const hw = this.#modbus.createHwModbusKit(kit, tx, this.#ctx);

    // Everything that can refuse the config comes before `open()` (14 §6).
    const units: Unit[] = [];
    for (const { unit, definition } of devices) {
      units.push({ unitId: unit, ...(await this.#load(hw, definition)) });
    }
    const rates = this.#rates(config.rates, units);

    await tx.open();
    this.#kit = kit;
    this.#hw = hw;
    this.#transport = tx;
    this.#units = units.map(({ unitId, def, resolved }) => {
      const label = { en: `Section ${String(unitId)} · ${def.name}` };
      hw.bindTypeInfo(unitId, def, label);
      const binding = hw.bindDefinition(unitId, resolved, rates, label);
      return { unitId, def, resolved, binding };
    });
  }

  start(): Promise<void> {
    const kit = this.#kit;
    const hw = this.#hw;
    if (kit === undefined || hw === undefined) throw new Error('start() before configure()');
    kit.attach();
    for (const unit of this.#units) {
      this.#connect(hw, unit).catch((error: unknown) => {
        this.#ctx.log.error('the handshake loop ended', error, { unit: unit.unitId });
      });
    }
    return Promise.resolve();
  }

  /** Nothing to finish: a handshake and a scan only read. */
  drain(): Promise<void> {
    return Promise.resolve();
  }

  async stop(): Promise<void> {
    this.#stopped.abort();
    for (const { binding } of this.#units) binding.unbind();
    await this.#transport?.close();
  }

  async #load(hw: HwModbusKit, id: string): Promise<Pick<Unit, 'def' | 'resolved'>> {
    const { plugins, configDir } = this.#ctx;
    const loaded = await this.#modbus.loadDefinition(id, {
      plugins,
      configDir,
      readFile: (path) => readFile(path, 'utf8'),
    });
    const resolved = loaded.ok ? await hw.resolveDefinition(loaded.value) : loaded;
    if (!loaded.ok || !resolved.ok) {
      const failed = loaded.ok ? resolved : loaded;
      const issues = (failed.ok ? [] : failed.issues).map(
        ({ path, code, message }) => `${path.join('.')} ${code}: ${JSON.stringify(message)}`,
      );
      throw new Error(`definition "${id}" cannot be used: ${issues.join('; ')}`);
    }
    // A name that is no plugin must not reach the retry loop (12 §10).
    const { handshake } = loaded.value;
    if (handshake !== 'none') {
      try {
        await hw.resolveHandshake(handshake);
      } catch (error) {
        throw new Error(`definition "${id}", handshake "${handshake}": ${String(error)}`, {
          cause: error,
        });
      }
    }
    return { def: loaded.value, resolved: resolved.value };
  }

  /** The defaults with the overrides of the config; every rate a block names must be in it. */
  #rates(
    overrides: Readonly<Record<string, number>> | undefined,
    units: readonly Unit[],
  ): RateTable {
    const rates = new Map(
      Object.entries({ ...DEFAULT_RATES, ...overrides }).map(([name, ms]) => [
        name,
        this.#lib.millis(ms),
      ]),
    );
    for (const { def } of units) {
      const missing = def.blocks.find((block) => !rates.has(block.rate));
      if (missing !== undefined) {
        throw new Error(`definition "${def.id}": no period for the rate "${missing.rate}"`);
      }
    }
    return Object.fromEntries(rates);
  }

  /** Retries the handshake until it succeeds or the driver stops (14 §6). */
  async #connect(hw: HwModbusKit, { unitId, def, binding }: Bound): Promise<void> {
    const { signal } = this.#stopped;
    let logged: string | undefined;
    while (!signal.aborted) {
      let failure: string;
      try {
        const result = await hw.handshake(unitId, def);
        if (result.ok) {
          // Does nothing after `unbind()`.
          binding.markReady();
          return;
        }
        failure = [result.reason, result.detail].filter(Boolean).join(': ');
      } catch (error) {
        failure = String(error);
      }
      // Once per kind of failure, not every 5 s.
      if (failure !== logged) {
        logged = failure;
        this.#ctx.log.warn('the handshake failed', { unit: unitId, failure });
      }
      try {
        await this.#ctx.clock.sleep(this.#lib.millis(RETRY_MS), signal);
      } catch (error) {
        // `stop()` rejects the sleep; anything else is a bug.
        if (!this.#stopped.signal.aborted) throw error;
      }
    }
  }
}

/** The config's transport, without the members it leaves out. */
function transportOf(
  t: Extract<OnboardConfig, { source: 'manual' }>['transport'],
): ModbusTransportConfig {
  return {
    kind: 'modbus-tcp',
    host: t.host,
    port: t.port,
    ...(t.timeoutMs !== undefined && { timeoutMs: t.timeoutMs }),
    ...(t.maxFailures !== undefined && { maxFailures: t.maxFailures }),
    ...(t.probeMs !== undefined && { probeMs: t.probeMs }),
  };
}
