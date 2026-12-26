import type { InstanceContext, ModuleInstance } from '@kapsle/module-sdk';

import type { MainConfig } from './main-config.js';

/** The `main` driver (03 §2): an adapter over `ctx.mainControl`. */
export class MainDriver implements ModuleInstance<MainConfig> {
  readonly #ctx: InstanceContext;

  constructor(ctx: InstanceContext) {
    this.#ctx = ctx;
  }

  configure(): Promise<void> {
    return this.#notImplemented('configure');
  }

  start(): Promise<void> {
    return this.#notImplemented('start');
  }

  drain(): Promise<void> {
    return this.#notImplemented('drain');
  }

  stop(): Promise<void> {
    return this.#notImplemented('stop');
  }

  #notImplemented(method: string): Promise<never> {
    return Promise.reject(new Error(`NotImplemented: ${this.#ctx.id} ${method}`));
  }
}
