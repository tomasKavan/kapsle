import { isDeepStrictEqual } from 'node:util';

import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import {
  millis,
  scheduleRepeating,
  type InstanceContext,
  type ModuleInstance,
  type RepeatingTask,
} from '@kapsle/module-sdk';

import { LoadReader } from './load-reader.js';
import { readInfo } from './read-info.js';
import { readNetwork } from './read-network.js';
import type { SystemConfig } from './system-config.js';
import type { SystemHost } from './system-host.js';
import type { SystemInfo } from './system-info.js';
import type { SystemLoad } from './system-load.js';
import type { SystemNetwork } from './system-network.js';
import { SystemReading } from './system-reading.js';

/** 17 §2: `load` and `network` are read every 5 s. */
const SCAN_INTERVAL = millis(5_000);

/** One `system` driver instance. */
export class SystemDriver implements ModuleInstance<SystemConfig> {
  readonly #ctx: InstanceContext;
  readonly #host: SystemHost;
  readonly #kit: DriverKit;
  readonly #scans: RepeatingTask[] = [];
  #stopped = false;
  #config: SystemConfig | undefined;
  #info: SystemReading<SystemInfo> | undefined;

  constructor(ctx: InstanceContext, host: SystemHost) {
    this.#ctx = ctx;
    this.#host = host;
    this.#kit = driverKit.create(ctx);
  }

  async configure(config: SystemConfig): Promise<void> {
    this.#config = config;
    this.#info = await SystemReading.bind<SystemInfo>(this.#kit, this.#ctx, 'info');
    await this.#readInfo();
  }

  async start(): Promise<void> {
    const loadReader = new LoadReader(this.#host, this.#ctx.clock);
    const load = await SystemReading.bind<SystemLoad>(this.#kit, this.#ctx, 'load');
    const network = await SystemReading.bind<SystemNetwork>(this.#kit, this.#ctx, 'network');
    const scans = [
      async (): Promise<void> => {
        const read = await loadReader.read();
        if (!this.#stopped) load.update(read);
      },
      async (): Promise<void> => {
        const read = await readNetwork(this.#host, this.#ctx.clock);
        if (!this.#stopped) network.update(read);
      },
    ];
    await Promise.all(scans.map((scan) => scan()));
    this.#kit.attach();
    for (const scan of scans) {
      this.#scans.push(scheduleRepeating(this.#ctx.clock, SCAN_INTERVAL, 'skip', scan));
    }
  }

  async reload(config: SystemConfig): Promise<void> {
    if (isDeepStrictEqual(config, this.#config)) return;
    this.#config = config;
    await this.#readInfo();
  }

  drain(): Promise<void> {
    this.#stopped = true;
    for (const scan of this.#scans.splice(0)) scan.stop();
    return Promise.resolve();
  }

  stop(): Promise<void> {
    return this.drain();
  }

  async #readInfo(): Promise<void> {
    this.#info?.update(await readInfo(this.#host, this.#ctx.clock));
  }
}
