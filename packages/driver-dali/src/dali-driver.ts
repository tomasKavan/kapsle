import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import type { createLineTransport, LineTransport } from '@kapsle/line-kit';
import type { createModbusTransport, ModbusTransport } from '@kapsle/modbus-kit';
import { kvClient, reservedTails } from '@kapsle/module-sdk';
import type { InstanceContext, ModuleInstance } from '@kapsle/module-sdk';

import { bindCommissioning } from './commissioning-binding.js';
import { DaliBus } from './dali-bus.js';
import type { DaliConfig } from './dali-config.js';
import type { DaliControllerFactory } from './dali-controller-factory.js';
import { DriverHealth } from './driver-health.js';
import { GearRecords, type SavedGear, type SavedGroup } from './gear-records.js';
import { withMember } from './with-member.js';

interface Transports {
  readonly createLineTransport: typeof createLineTransport;
  readonly createModbusTransport: typeof createModbusTransport;
}

/** One `dali` driver instance. */
export class DaliDriver implements ModuleInstance<DaliConfig> {
  readonly #ctx: InstanceContext;
  readonly #transports: Transports;
  readonly #kit: DriverKit;
  readonly #buses = new Map<number, DaliBus>();
  readonly #records: GearRecords;
  #saved: readonly SavedGear[] = [];
  #savedGroups: readonly SavedGroup[] = [];
  #transport: LineTransport | ModbusTransport | undefined;
  #health: DriverHealth | undefined;

  constructor(ctx: InstanceContext, transports: Transports) {
    this.#ctx = ctx;
    this.#transports = transports;
    // driver-kit has no `$health`: its request handler is put behind ours (05 §3).
    const messaging = withMember(ctx.messaging, 'onRequest', (handler) => {
      ctx.messaging.onRequest((req) => {
        const at: string = req.address;
        return req.method === 'GET' && at === reservedTails.health && this.#health !== undefined
          ? Promise.resolve(this.#health.answer(req))
          : handler(req);
      });
    });
    this.#kit = driverKit.create(withMember(ctx, 'messaging', messaging));
    this.#records = new GearRecords(kvClient(ctx.messaging), ctx.log);
  }

  async configure(config: DaliConfig): Promise<void> {
    const { use } = config.ctrl;
    const factory = await this.#ctx.plugins.resolve<DaliControllerFactory<unknown>>(
      'dali-controller',
      use,
    );
    const { codec } = factory.config;
    if (!codec.validate(config.ctrl.config)) throw new Error(`ctrl.config is refused by ${use}`);
    const { kind } = config.transport;
    if (!factory.acceptsTransport.includes(kind)) {
      throw new Error(`${use} does not accept a ${kind} transport`);
    }

    const { clock, log } = this.#ctx;
    const transport =
      config.transport.kind === 'line'
        ? this.#transports.createLineTransport(config.transport.line, { clock, log })
        : this.#transports.createModbusTransport(config.transport.modbus, this.#ctx);
    const controllers = factory.create(transport, codec.decode(config.ctrl.config), { clock, log });
    if (controllers.size === 0) throw new Error(`${use} has no DALI bus`);
    const healthChanged = () => this.#health?.update();
    for (const [index, controller] of controllers) {
      const deps = { clock, log, healthChanged, records: this.#records };
      this.#buses.set(index, new DaliBus(index, controller, deps));
    }

    // The owner of a transport opens it (13 §3).
    this.#transport = transport;
    await transport.open();
    await Promise.all(this.#all().map((bus) => bus.controller.open()));
    this.#health = new DriverHealth(this.#ctx, () =>
      this.#all().map((bus) => bus.controller.health()),
    );
    this.#saved = await this.#records.list();
    this.#savedGroups = await this.#records.listGroups();
  }

  start(): Promise<void> {
    for (const bus of this.#all()) {
      const groups = this.#savedGroups.filter(({ busIndex }) => busIndex === bus.index);
      bus.bind(this.#kit, new Map(groups.map(({ group, record }) => [group, record])));
    }
    // A record of a bus this controller does not have is kept and not bound.
    for (const { busIndex, shortAddr, record } of this.#saved) {
      this.#buses.get(busIndex)?.saveGear(this.#kit, shortAddr, record);
    }
    bindCommissioning(this.#kit, this.#buses, this.#records, this.#ctx);
    this.#kit.attach();
    for (const bus of this.#all()) bus.start();
    return Promise.resolve();
  }

  /** Ends the loops: the ramps and the `status` poll. */
  drain(): Promise<void> {
    for (const bus of this.#all()) bus.halt();
    return Promise.resolve();
  }

  async stop(): Promise<void> {
    for (const bus of this.#all()) bus.halt();
    await Promise.all(this.#all().map((bus) => bus.controller.close()));
    await this.#transport?.close();
  }

  #all(): readonly DaliBus[] {
    return [...this.#buses.values()];
  }
}
