import { isDeepStrictEqual } from 'node:util';

import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import { BootstrapApi } from './bootstrap-api.js';
import { bootstrapConfig, type BootstrapConfig } from './config.js';
import type { CreateHttpServer } from './http-server.js';
import { createNodeHttpServer } from './node-http-server.js';

/** What a test replaces; production passes nothing. */
export interface BootstrapDeps {
  readonly createServer?: CreateHttpServer;
}

/** The `bootstrap` api (03 §6) over the given server. */
export function createBootstrapPlugin(
  deps: BootstrapDeps = {},
): Plugin<ModuleDescriptor<BootstrapConfig>> {
  return ({ Values }) => ({
    meta: { label: { en: 'Bootstrap' } },
    config: bootstrapConfig(Values),
    isConfigEqual: isDeepStrictEqual,
    createInstance: (ctx) => new BootstrapApi(ctx, deps.createServer ?? createNodeHttpServer),
  });
}

/** The plugin of the manifest: the real server. */
export const bootstrapPlugin: Plugin<ModuleDescriptor<BootstrapConfig>> = createBootstrapPlugin();
