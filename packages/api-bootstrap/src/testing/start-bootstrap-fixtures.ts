// Harness of this package's tests: the api over `FakeHttp` and a scripted `main` driver.
import {
  createKit,
  driverId,
  messageId,
  millis,
  tail,
  type ConfigReading,
  type CoreKit,
  type EntryView,
  type InstanceInfo,
  type ModuleInstance,
  type Request,
  type Response,
  type Tail,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';

import type { BootstrapConfig } from '../config.js';
import { createBootstrapPlugin } from '../plugin.js';
import { FakeHttp } from './fake-http.js';

const { Values } = createKit('device');

/** The part of api-ws's schema (33 §10) a URL comes from: `listen` itself is optional. */
const wsSchema = Values.struct({
  listen: Values.optional(
    Values.struct({
      host: Values.string({ default: '0.0.0.0' }),
      port: Values.uint16({ default: 8401 }),
      tls: Values.optional(Values.struct({ certFile: Values.string(), keyFile: Values.string() })),
    }),
  ),
  publicUrl: Values.optional(Values.string()),
}).schema;

/** A kit of the kind `api`, with no host kits of its own. */
export const apiKit = (): CoreKit => createKit('api', { hostKits: { driver: {}, api: {} } });

/** A reading as it travels: plain JSON, as a body or an event carries it. */
const toWire = (value: object): Value => {
  const parse: (text: string) => Value = JSON.parse;
  return parse(JSON.stringify(value));
};

/** An entry of the `config` reading; a `ws` api naming `main` unless said. */
export function view(
  entry: EntryView['entry'] = { type: 'ws', drivers: ['*', 'main'] },
  rest: Partial<Omit<EntryView, 'entry'>> = {},
): EntryView {
  return { source: 'dynamic', state: 'active', entry, ...rest };
}

export function reading(apis: ConfigReading['apis'] = {}, revision = 1): ConfigReading {
  return { mode: 'dynamic', revision, drivers: {}, apis, issues: [] };
}

/** An instance of the `instances` reading; a running `ws` api linking `main` unless said. */
export function instance(patch: Partial<InstanceInfo> = {}): InstanceInfo {
  return {
    key: 'apis.ws',
    id: 'ws',
    kind: 'api',
    type: 'ws',
    source: 'dynamic',
    placement: 'worker_thread',
    state: 'running',
    since: new Date('2026-01-01T00:00:00Z'),
    links: [driverId('main')],
    ...patch,
  };
}

/** The `instances` reading as it travels, its dates encoded. */
const instancesToWire = (instances: readonly InstanceInfo[]): Value =>
  toWire(
    instances.map((info) => ({ ...info, since: Values.timestamp().codec.encode(info.since) })),
  );

/** What `main:apply` answers: a body, or a failed response. */
export type ApplyAnswer =
  { readonly body: Value } | { readonly error: Extract<Response, { ok: false }>['error'] };

export interface Options {
  /** The bootstrap's own config, as written. */
  readonly config?: Value;
  readonly reading?: ConfigReading;
  readonly instances?: readonly InstanceInfo[];
}

export interface Bootstrap {
  readonly http: FakeHttp;
  readonly ctx: FakeContext;
  readonly instance: ModuleInstance<BootstrapConfig>;
  /** Lets every answer and event that is on its way arrive. */
  settle(): Promise<void>;
  /** The `main:apply` calls, in order. */
  readonly applied: readonly Request[];
  /** What the next `main:apply` calls answer; `applied` unless said. */
  onApply(answer: () => ApplyAnswer): void;
  /** `main:config` changes. */
  change(next: ConfigReading): Promise<void>;
  /** `main:instances` changes. */
  changeInstances(next: readonly InstanceInfo[]): Promise<void>;
}

/** Makes and configures the api; `start` is the test's. */
export async function makeBootstrap(options: Options = {}): Promise<Bootstrap> {
  const http = new FakeHttp();
  const descriptor = await createBootstrapPlugin({ createServer: http.createServer })(apiKit());
  const ctx = fakeContext({ id: driverId('bootstrap'), type: 'bootstrap' });

  let current = options.reading ?? reading();
  let instances = options.instances ?? [];
  let onApply: () => ApplyAnswer = () => ({
    body: { outcome: 'applied', revision: current.revision + 1, plan: { 'apis.ws': 'start' } },
  });
  const listeners = new Set<(changed: Tail, value: Value) => void>();
  const applied: Request[] = [];

  const respond = (req: Request, answer: ApplyAnswer): Response => {
    const head = { v: 1 as const, id: messageId('main'), re: req.id };
    return 'error' in answer
      ? { ...head, ok: false, error: answer.error }
      : { ...head, ok: true, body: answer.body };
  };
  const answerTo = (req: Request): ApplyAnswer => {
    switch (String(req.address)) {
      case 'main:config':
        return { body: toWire(current) };
      case 'main:instances':
        return { body: instancesToWire(instances) };
      case 'main:describe':
        return { body: toWire({ meta: { label: { en: 'WS API' } }, forms: { config: wsSchema } }) };
      case 'main:apply':
        applied.push(req);
        return onApply();
      default:
        return { error: { kind: 'unknown-address', detail: String(req.address) } };
    }
  };
  ctx.messaging.peer(driverId('main'), {
    onRequest: (req) => Promise.resolve(respond(req, answerTo(req))),
    onEmit: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });

  const instance = descriptor.createInstance(ctx);
  await instance.configure(
    descriptor.config.codec.decode(options.config ?? { enabled: 'auto', listen: {} }),
  );

  const settle = () => ctx.clock.advance(millis(0));

  const emit = async (name: 'config' | 'instances', value: Value) => {
    for (const listener of listeners) listener(tail(name), value);
    await settle();
  };

  return {
    http,
    ctx,
    instance,
    settle,
    applied,
    onApply(answer) {
      onApply = answer;
    },
    async change(next) {
      current = next;
      await emit('config', toWire(next));
    },
    async changeInstances(next) {
      instances = next;
      await emit('instances', instancesToWire(next));
    },
  };
}

/** `makeBootstrap`, started and settled. */
export async function startBootstrap(options: Options = {}): Promise<Bootstrap> {
  const api = await makeBootstrap(options);
  await api.instance.start();
  await api.settle();
  return api;
}
