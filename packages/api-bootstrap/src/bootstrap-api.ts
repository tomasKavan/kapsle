import {
  address,
  driverId,
  tail,
  type ConfigReading,
  type InstanceContext,
  type ModuleInstance,
  type Response,
  type Value,
} from '@kapsle/module-sdk';
import { z } from 'zod';

import type { BootstrapConfig } from './config.js';
import { errorAnswer, internalErrorAnswer, jsonAnswer, type CallError } from './http-answers.js';
import type { CreateHttpServer, HttpRequest, HttpResponse, HttpServer } from './http-server.js';
import { wsApisSeeingMain, wsSeesMain, type SeenInstance } from './listen.js';
import {
  applyAnswer,
  configAnswer,
  describeAnswer,
  instancesAnswer,
  wsEntry,
  type WsFileEntry,
} from './main-answers.js';
import { setupPage } from './setup-page.js';
import { urlOf } from './url-of.js';

const main = driverId('main');
const CONFIG = address(main, tail('config'));
const INSTANCES = address(main, tail('instances'));
const DESCRIBE = address(main, tail('describe'));
const APPLY = address(main, tail('apply'));

/** The body of `POST /setup` (03 §6.3). */
const setupBody = z.strictObject({
  host: z.string().optional(),
  port: z.number(),
  tls: z.strictObject({ certFile: z.string(), keyFile: z.string() }).optional(),
  publicUrl: z.string().optional(),
});

/** What a call to `main` gave. */
type Asked<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: CallError };

/** An answer of `main` through its schema; one that does not fit is a bug and throws. */
async function parsed<T>(pending: PromiseLike<Response>, schema: z.ZodType<T>): Promise<Asked<T>> {
  const response = await pending;
  return response.ok
    ? { ok: true, value: schema.parse(response.body) }
    : { ok: false, error: response.error };
}

const badPayload = (detail: string): HttpResponse =>
  jsonAnswer(400, { error: 'bad-payload', detail });

/** The hostname the browser asked for (03 §7). */
function browserHostname({ headers }: HttpRequest): string {
  const url = `http://${headers['host'] ?? ''}`;
  return URL.canParse(url) ? new URL(url).hostname : 'localhost';
}

/** The `bootstrap` api (03 §6): sets up the first `ws` api. */
export class BootstrapApi implements ModuleInstance<BootstrapConfig> {
  readonly #ctx: InstanceContext;
  readonly #createServer: CreateHttpServer;
  #config: BootstrapConfig | undefined;
  /** The latest `main:config`; absent until `main` has answered once. */
  #reading: ConfigReading | undefined;
  /** The latest `main:instances`; absent until `main` has answered once. */
  #instances: readonly SeenInstance[] | undefined;
  #server: HttpServer | undefined;
  #draining = false;
  /** Listening and closing run one after another. */
  #queue: Promise<void> = Promise.resolve();

  constructor(ctx: InstanceContext, createServer: CreateHttpServer) {
    this.#ctx = ctx;
    this.#createServer = createServer;
  }

  configure(config: BootstrapConfig): Promise<void> {
    this.#config = config;
    return Promise.resolve();
  }

  async start(): Promise<void> {
    // Read first, so `auto` does not open a listener it has to close at once.
    const [config, instances] = await Promise.all([this.#readConfig(), this.#readInstances()]);
    if (config.ok) this.#reading = config.value;
    else this.#ctx.log.warn('cannot read main:config yet', { error: config.error.kind });
    if (instances.ok) this.#instances = instances.value;
    else this.#ctx.log.warn('cannot read main:instances yet', { error: instances.error.kind });
    await this.#sync();
    this.#ctx.messaging.subscribe(CONFIG, (event) => {
      this.#onConfig(event.value);
    });
    this.#ctx.messaging.subscribe(INSTANCES, (event) => {
      this.#onInstances(event.value);
    });
  }

  drain(): Promise<void> {
    this.#draining = true;
    this.#ctx.messaging.unsubscribe(CONFIG);
    this.#ctx.messaging.unsubscribe(INSTANCES);
    return this.#sync();
  }

  stop(): Promise<void> {
    return this.drain();
  }

  #onConfig(value: Value): void {
    const reading = configAnswer.safeParse(value);
    if (!reading.success) {
      this.#ctx.log.error('main:config is not a config reading', reading.error);
      return;
    }
    this.#reading = reading.data;
    this.#resync();
  }

  #onInstances(value: Value): void {
    const instances = instancesAnswer.safeParse(value);
    if (!instances.success) {
      this.#ctx.log.error('main:instances is not an instances reading', instances.error);
      return;
    }
    this.#instances = instances.data;
    this.#resync();
  }

  #resync(): void {
    this.#sync().catch((error: unknown) => {
      this.#ctx.log.error('cannot listen again', error);
    });
  }

  /** Opens or closes the listener as the config and the latest reading say (03 §6.2). */
  #sync(): Promise<void> {
    const done = this.#queue.then(() => this.#reconcile());
    // The caller gets the failure; the queue only waits for the end.
    this.#queue = done.then(
      () => undefined,
      () => undefined,
    );
    return done;
  }

  async #reconcile(): Promise<void> {
    const config = this.#config;
    if (config === undefined) throw new Error('start before configure');
    const replaced =
      config.enabled === 'auto' &&
      this.#reading !== undefined &&
      wsSeesMain(this.#reading, this.#instances ?? []);
    const wanted = !this.#draining && !replaced;
    if (wanted && this.#server === undefined) {
      const { host, port } = config.listen;
      const server = this.#createServer((request) => this.#handle(request));
      try {
        await server.listen(host, port);
      } catch (error) {
        throw new Error(`cannot listen on ${host}:${String(port)}: ${String(error)}`, {
          cause: error,
        });
      }
      this.#server = server;
    } else if (!wanted && this.#server !== undefined) {
      const server = this.#server;
      this.#server = undefined;
      await server.close();
    }
  }

  async #handle(request: HttpRequest): Promise<HttpResponse> {
    const [path] = request.path.split('?');
    try {
      if (request.method === 'GET' && path === '/') return await this.#page(request);
      if (request.method === 'POST' && path === '/setup') return await this.#setup(request);
      return jsonAnswer(404, { error: 'unknown-address' });
    } catch (error) {
      return internalErrorAnswer(this.#ctx.log, String(error));
    }
  }

  /** `GET /`: the form, or the way to the `ws` api once there is one (03 §6.3). */
  async #page(request: HttpRequest): Promise<HttpResponse> {
    const apis = this.#reading === undefined ? [] : wsApisSeeingMain(this.#reading);
    const ws = apis.find((api) => api.state === 'active') ?? apis[0];
    if (ws === undefined) {
      return {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        body: setupPage,
      };
    }
    const url = await this.#wsUrl(wsEntry.parse(ws.entry), browserHostname(request));
    if (!url.ok) return errorAnswer(this.#ctx.log, url.error);
    return { status: 302, headers: { location: url.value, 'cache-control': 'no-store' }, body: '' };
  }

  /** `POST /setup`: creates the `ws` api (03 §6.3). */
  async #setup(request: HttpRequest): Promise<HttpResponse> {
    // Also keeps other sites out: a browser does not send this type across origins unasked.
    const type = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') return badPayload('the body has to be application/json');
    let json: unknown;
    try {
      json = JSON.parse(request.body);
    } catch {
      return badPayload('the body is not JSON');
    }
    const body = setupBody.safeParse(json);
    if (!body.success) return badPayload(z.prettifyError(body.error));

    let reading = this.#reading;
    if (reading === undefined) {
      const read = await this.#readConfig();
      if (!read.ok) return errorAnswer(this.#ctx.log, read.error);
      reading = read.value;
    }
    let instances = this.#instances;
    if (instances === undefined) {
      const read = await this.#readInstances();
      if (!read.ok) return errorAnswer(this.#ctx.log, read.error);
      instances = read.value;
    }
    if (wsSeesMain(reading, instances)) return jsonAnswer(409, { error: 'ws-exists' });

    const { host, port, tls, publicUrl } = body.data;
    const listen = {
      port,
      ...(host !== undefined && { host }),
      ...(tls !== undefined && { tls }),
    };
    const link = publicUrl === undefined ? {} : { publicUrl };
    // Before `apply`: once it has answered, nothing may stand between it and the 201.
    const url = await this.#wsUrl({ listen, ...link }, browserHostname(request));
    if (!url.ok) return errorAnswer(this.#ctx.log, url.error);

    const applied = await parsed(
      this.#ctx.messaging.call(APPLY, {
        baseRevision: reading.revision,
        apis: {
          set: {
            ws: {
              type: 'ws',
              drivers: ['*', 'main'],
              listen,
              ...link,
              extensions: [{ use: 'public' }, { use: 'inspector' }],
            },
          },
        },
      }),
      applyAnswer,
    );
    if (!applied.ok) return errorAnswer(this.#ctx.log, applied.error);
    if (applied.value.outcome === 'invalid') {
      return jsonAnswer(422, { issues: applied.value.issues });
    }
    return jsonAnswer(201, { url: url.value });
  }

  #readConfig(): Promise<Asked<ConfigReading>> {
    return parsed(this.#ctx.messaging.get(CONFIG), configAnswer);
  }

  #readInstances(): Promise<Asked<readonly SeenInstance[]>> {
    return parsed(this.#ctx.messaging.get(INSTANCES), instancesAnswer);
  }

  /** {@link urlOf} of an entry as in the file, which stores no defaults (03 §7). */
  async #wsUrl(entry: WsFileEntry, hostname: string): Promise<Asked<string>> {
    const { publicUrl, listen } = entry;
    let host = listen?.host;
    let port = listen?.port;
    if (publicUrl === undefined && (host === undefined || port === undefined)) {
      const described = await parsed(
        this.#ctx.messaging.call(DESCRIBE, { kind: 'api', id: 'ws' }),
        describeAnswer,
      );
      if (!described.ok) return described;
      const { fields } = described.value.forms.config.fields.listen;
      host ??= fields.host.default;
      port ??= fields.port.default;
    }
    // With `publicUrl` host and port say nothing.
    const at = { host: host ?? '', port: port ?? 0, tls: listen?.tls };
    return { ok: true, value: urlOf({ publicUrl, listen: at }, hostname) };
  }
}
