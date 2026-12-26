import { isDeepStrictEqual } from 'node:util';

import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import {
  millis,
  scheduleRepeating,
  tail,
  type CallOutcome,
  type InstanceContext,
  type ModuleInstance,
  type RepeatingTask,
} from '@kapsle/module-sdk';

import { LoadReader } from './load-reader.js';
import { logSources } from './log-sources.js';
import { readInfo } from './read-info.js';
import { readLogPage, type LogRead } from './read-log-page.js';
import { readNetwork } from './read-network.js';
import { readProcesses } from './read-processes.js';
import type { SystemConfig } from './system-config.js';
import type { SystemMethodDevice } from './system-devices.js';
import type { HostResult, SystemHost } from './system-host.js';
import type { SystemInfo } from './system-info.js';
import type { SystemLoad } from './system-load.js';
import type { LogPage, LogQuery } from './system-log.js';
import type { SystemNetwork } from './system-network.js';
import type { Process } from './system-process.js';
import { SystemReading } from './system-reading.js';
import { withinBound } from './within-read-bound.js';

/** 17 §2: `load` and `network` are read every 5 s. */
const SCAN_INTERVAL = millis(5_000);

type LogError = 'source-not-found' | 'cursor-invalid';

/** 17 §2: a method that is not done after 2 s. */
const TOO_LATE = { ok: false, kind: 'timeout', detail: 'not done within 2 s' } as const;

/** One `system` driver instance. */
export class SystemDriver implements ModuleInstance<SystemConfig> {
  readonly #ctx: InstanceContext;
  readonly #host: SystemHost;
  readonly #kit: DriverKit;
  readonly #scans: RepeatingTask[] = [];
  readonly #stopping = new AbortController();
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
    await this.#bindMethods();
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
    this.#stopping.abort();
    for (const scan of this.#scans.splice(0)) scan.stop();
    return Promise.resolve();
  }

  stop(): Promise<void> {
    return this.drain();
  }

  /** Binds `processes`, `log` and the list of log sources (17 §2, §7.1). */
  async #bindMethods(): Promise<void> {
    const processes =
      await this.#kit.resolveDeviceKind<SystemMethodDevice<readonly Process[]>>('processes');
    const log =
      await this.#kit.resolveDeviceKind<SystemMethodDevice<LogPage, LogQuery, LogError>>('log');
    const listed = this.#kit.bindDevice(tail('processes'), processes, { '@': {} }).fields['@'];
    const paged = this.#kit.bindDevice(tail('log'), log, { '@': {} }).fields['@'];
    if (listed === undefined || paged === undefined) throw new Error('a method is not bound');

    this.#kit.onCall(listed, () => this.#processes());
    this.#kit.onCall(paged, (query: LogQuery) => this.#log(query));
    this.#kit.registerRefType('system.logSource', {
      list: () => Promise.resolve(this.#logSources().map(({ id }) => ({ id, label: id }))),
    });
  }

  async #processes(): Promise<CallOutcome<readonly Process[]>> {
    const read = await withinBound<HostResult<readonly Process[]> | typeof TOO_LATE>(
      this.#ctx.clock,
      readProcesses(this.#host, this.#ctx.clock, this.#stopping.signal),
      TOO_LATE,
    );
    if (read.ok) return { ok: true, result: read.value };
    if (read.kind === 'timeout') return read;
    return { ok: false, kind: 'unreachable', detail: read.detail };
  }

  async #log(query: LogQuery): Promise<CallOutcome<LogPage, LogError>> {
    const source = this.#logSources().find(({ id }) => id === query.source);
    if (source === undefined) {
      return refused('source-not-found', `there is no log source ${query.source}`);
    }
    const read = await withinBound<LogRead | typeof TOO_LATE>(
      this.#ctx.clock,
      readLogPage(this.#host, source, query),
      TOO_LATE,
    );
    if (read.ok) return { ok: true, result: read.page };
    if (read.kind === 'cursor-invalid') return refused(read.kind, read.detail);
    return { ok: false, kind: read.kind, detail: read.detail };
  }

  #logSources(): ReturnType<typeof logSources> {
    return logSources(this.#ctx.daemonLogFile(), this.#config ?? {});
  }

  async #readInfo(): Promise<void> {
    this.#info?.update(await readInfo(this.#host, this.#ctx.clock));
  }
}

function refused(domainErrorKind: LogError, detail: string): CallOutcome<never, LogError> {
  return { ok: false, kind: 'domain-error', domainErrorKind, detail };
}
