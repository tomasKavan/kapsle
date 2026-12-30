import { Values, type PluginMeta, type ValueType } from '@kapsle/module-sdk';

import type { DaliControllerFactory } from '../dali-controller-factory.js';
import type { DaliController } from '../dali-controller.js';
import type { FakeDaliController } from './fake-dali-controller.js';

/** Hands out the given controllers, one per `busIndex` (18 §12.1). */
export class FakeDaliControllerFactory implements DaliControllerFactory<unknown> {
  readonly ctrlKind: string = 'dali-fake';
  readonly acceptsTransport: readonly ('line' | 'modbus')[] = ['line', 'modbus'];
  readonly meta: PluginMeta = { label: { en: 'Fake DALI controller' } };
  readonly config: ValueType<unknown> = Values.struct({});
  readonly #buses: Record<number, FakeDaliController>;
  readonly #created: { transport: unknown; config: unknown }[] = [];

  constructor(buses: Record<number, FakeDaliController>) {
    this.#buses = buses;
  }

  /** What each `create` was given. */
  get created(): readonly { transport: unknown; config: unknown }[] {
    return this.#created;
  }

  create(transport: unknown, config: unknown): ReadonlyMap<number, DaliController> {
    this.#created.push({ transport, config });
    return new Map(
      Object.entries(this.#buses).map(([busIndex, controller]) => [Number(busIndex), controller]),
    );
  }
}
