import { createPluginRegistry, driverId, SystemClock } from '@kapsle/module-sdk';
import type {
  CalendarClock,
  Clock,
  InstanceContext,
  Manifest,
  ManifestEntry,
  ModuleDescriptor,
  ModuleInstance,
  Value,
} from '@kapsle/module-sdk';

import { createSuspendableDispatcher, type SuspendableDispatcher } from './dispatcher.js';
import { hostKits } from './host-kits.js';
import { createInstanceLogger } from './instance-logger.js';
import type { LinkDeps } from './link-net.js';
import {
  hostMessage,
  spawnMessage,
  value,
  type PlainEntry,
  type SpawnMessage,
} from './runner-messages.js';

/** The bootstrap's end of the channel to its runner. */
export interface BootstrapPort {
  postMessage(msg: Value): void;
  onMessage(cb: (msg: Value) => void): void;
}

/** What the bootstrap needs from outside; the defaults are the real ones. */
export interface BootstrapDeps extends LinkDeps {
  readonly clock?: Clock;
  readonly calendar?: CalendarClock;
  /** Awaited before each call of the instance; how a fake hangs one. */
  readonly before?: (method: 'configure' | 'start' | 'drain' | 'stop') => Promise<void>;
}

/** A running bootstrap. */
export interface Bootstrap {
  /** Closes the links, as the end of the thread or process would. */
  close(): Promise<void>;
}

interface Module {
  readonly descriptor: ModuleDescriptor<unknown>;
  readonly instance: ModuleInstance<unknown>;
}

interface Host extends Bootstrap {
  serve(msg: Value): void;
}

/**
 * The instance's side of a `Runner` (02 §8): resolves the module, wires `ctx` (05 §10) and calls the
 * instance as the messages say. The first message is the one of `spawn`.
 */
export function runBootstrap(port: BootstrapPort, deps: BootstrapDeps = {}): Bootstrap {
  let hosted: Host | undefined;
  port.onMessage((msg) => {
    if (hosted === undefined) hosted = host(spawnMessage.parse(msg), port, deps);
    else hosted.serve(msg);
  });
  return { close: () => hosted?.close() ?? Promise.resolve() };
}

/** Hosts the one instance that `spawned` names. */
function host(spawned: SpawnMessage, port: BootstrapPort, deps: BootstrapDeps): Host {
  const { kind, type, id, runtimeDir } = spawned;
  const clock = deps.clock ?? new SystemClock();
  // eslint-disable-next-line no-restricted-syntax -- 07 §4.1.1: this is the system `CalendarClock`
  const calendar = deps.calendar ?? { now: () => new Date() };
  const before = deps.before ?? (() => Promise.resolve());
  const plugins = createPluginRegistry(manifestOf(spawned.manifest), hostKits);
  const log = createInstanceLogger((message) => {
    // The message is a JSON copy already; the parse gives it the type of one.
    port.postMessage({ op: 'log', message: value.parse(message) });
  });

  let dispatcher: SuspendableDispatcher | undefined;
  let module: Module | undefined;
  let closed = false;
  /** Set by a `configure` that succeeded in time; `start` needs it (02 §7). */
  let configured: Module | undefined;
  /** The `configure` whose success still counts. */
  let configuring: symbol | undefined;
  /** Counts the calls, so that a late failure does not close the links of a retry. */
  let attempt = 0;

  // One change of the links at a time.
  let wiring: Promise<unknown> = Promise.resolve();
  const wire = <T>(task: () => Promise<T>): Promise<T> => {
    const result = wiring.then(task);
    const settled = (): void => undefined;
    wiring = result.then(settled, settled);
    return result;
  };

  /** Listens and connects (05 §11); the first time, this makes `ctx.messaging`. */
  const link = (): Promise<SuspendableDispatcher> =>
    wire(async () => {
      if (closed) throw new Error('the instance is closed');
      if (dispatcher !== undefined) await dispatcher.resume();
      else {
        dispatcher = await createSuspendableDispatcher(
          {
            instanceId: driverId(id),
            instanceType: kind,
            runtimeDir,
            links: spawned.links.map((name) => driverId(name)),
            clock,
            log,
          },
          deps,
        );
      }
      return dispatcher;
    });

  const unlink = (): Promise<void> => wire(async () => dispatcher?.suspend());

  const close = (): Promise<void> => {
    closed = true;
    return wire(async () => dispatcher?.close());
  };

  const load = async ({ messaging }: SuspendableDispatcher): Promise<Module> => {
    if (module !== undefined) return module;
    const descriptor = await plugins.resolve<ModuleDescriptor<unknown>>(kind, type);
    const ctx: InstanceContext = Object.freeze({
      get id(): never {
        throw new Error('NotImplemented: InstanceContext.id');
      },
      get type(): never {
        throw new Error('NotImplemented: InstanceContext.type');
      },
      log,
      clock,
      calendar,
      messaging,
      plugins,
      reportFatal: (detail: string) => {
        port.postMessage({ op: 'fatal', detail });
      },
    });
    module = { descriptor, instance: descriptor.createInstance(ctx) };
    return module;
  };

  /** Runs `configure` or `start`; a failure closes the links (05 §12). */
  const call = async (seq: number, run: () => Promise<void>): Promise<void> => {
    attempt += 1;
    const own = attempt;
    try {
      await run();
    } catch (error) {
      if (own === attempt) await unlink();
      port.postMessage({ op: 'result', seq, error: reasonOf(error) });
      return;
    }
    port.postMessage({ op: 'result', seq });
  };

  const configure = async (body: Value): Promise<void> => {
    const own = Symbol('configure');
    configuring = own;
    configured = undefined;
    const loaded = await load(await link());
    await before('configure');
    await loaded.instance.configure(loaded.descriptor.config.codec.decode(body));
    if (configuring === own) configured = loaded;
  };

  const start = async (): Promise<void> => {
    if (configured === undefined) throw new Error('not configured');
    const { instance } = configured;
    await link();
    await before('start');
    await instance.start();
  };

  const stop = async (drain: boolean): Promise<void> => {
    let error: string | undefined;
    try {
      if (module !== undefined) {
        if (drain) {
          await before('drain');
          await module.instance.drain();
          port.postMessage({ op: 'drained' });
        }
        await before('stop');
        await module.instance.stop();
      }
      await close();
    } catch (thrown) {
      error = reasonOf(thrown);
    }
    port.postMessage({ op: 'stopped', ...(error === undefined ? {} : { error }) });
  };

  return {
    close,
    serve(msg) {
      const message = hostMessage.parse(msg);
      switch (message.op) {
        case 'configure':
          void call(message.seq, () => configure(message.body));
          break;
        case 'start':
          void call(message.seq, start);
          break;
        case 'stop':
          void stop(true);
          break;
        case 'halt':
          void stop(false);
          break;
        case 'unlink':
          // A call overran: a `configure` that still ends does not count.
          configuring = undefined;
          attempt += 1;
          void unlink();
          break;
      }
    },
  };
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function entryOf({
  export: name,
  namespaceSegment,
  ...rest
}: PlainEntry): ManifestEntry & { namespaceSegment?: number } {
  return {
    ...rest,
    ...(name === undefined ? {} : { export: name }),
    ...(namespaceSegment === undefined ? {} : { namespaceSegment }),
  };
}

function manifestOf({ kinds, plugins }: SpawnMessage['manifest']): Manifest {
  return {
    kinds: new Map(kinds.map(([kind, entry]) => [kind, entryOf(entry)])),
    plugins: new Map(
      plugins.map(([kind, ids]) => [kind, new Map(ids.map(([id, entry]) => [id, entryOf(entry)]))]),
    ),
  };
}
