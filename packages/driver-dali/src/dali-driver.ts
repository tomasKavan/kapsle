import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import type { createLineTransport, LineTransport } from '@kapsle/line-kit';
import type { createModbusTransport, ModbusTransport } from '@kapsle/modbus-kit';
import { groupId, reservedTails, tail } from '@kapsle/module-sdk';
import type { InstanceContext, ModuleInstance } from '@kapsle/module-sdk';

import { DaliBus } from './dali-bus.js';
import type { DaliConfig } from './dali-config.js';
import type { DaliControllerFactory } from './dali-controller-factory.js';
import { DriverHealth } from './driver-health.js';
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
  readonly #buses: DaliBus[] = [];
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
    for (const [index, controller] of controllers) {
      this.#buses.push(new DaliBus(index, controller, () => this.#health?.update()));
    }

    // The owner of a transport opens it (13 §3).
    this.#transport = transport;
    await transport.open();
    await Promise.all(this.#buses.map((bus) => bus.controller.open()));
    this.#health = new DriverHealth(this.#ctx, () =>
      this.#buses.map((bus) => bus.controller.health()),
    );
  }

  start(): Promise<void> {
    for (const bus of this.#buses) {
      const root = `bus.${String(bus.index)}`;
      const parent = groupId(root);
      this.#kit.defineGroup(parent, { label: { en: `Bus ${String(bus.index)}` } });
      this.#kit.defineGroup(groupId(`${root}/gear`), { label: { en: 'Gear' }, parent });
      this.#kit.defineGroup(groupId(`${root}/group`), { label: { en: 'Groups' }, parent });
      bus.bind(this.#kit, tail(root, 'raw'), parent);
    }
    this.#kit.attach();
    return Promise.resolve();
  }

  /** No loop of its own yet: nothing to drain. */
  drain(): Promise<void> {
    return Promise.resolve();
  }

  async stop(): Promise<void> {
    await Promise.all(this.#buses.map((bus) => bus.controller.close()));
    await this.#transport?.close();
  }
}
