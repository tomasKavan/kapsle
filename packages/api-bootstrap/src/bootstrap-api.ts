import type { InstanceContext, ModuleInstance } from '@kapsle/module-sdk';

import type { BootstrapConfig } from './config.js';
import type { CreateHttpServer } from './http-server.js';

/** The `bootstrap` api (03 §6): sets up the first `ws` api. */
export class BootstrapApi implements ModuleInstance<BootstrapConfig> {
  readonly #ctx: InstanceContext;
  readonly #createServer: CreateHttpServer;

  constructor(ctx: InstanceContext, createServer: CreateHttpServer) {
    this.#ctx = ctx;
    this.#createServer = createServer;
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
    // Names the server factory only so that it counts as read until `start` uses it.
    const server = this.#createServer.name;
    return Promise.reject(new Error(`NotImplemented: ${this.#ctx.id} ${method} ${server}`));
  }
}
