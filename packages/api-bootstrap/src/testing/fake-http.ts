import type {
  CreateHttpServer,
  HttpHandler,
  HttpRequest,
  HttpResponse,
  HttpServer,
} from '../http-server.js';

/** What happened to the fake network, in order. `close` is the asking, `closed` the end of it. */
export type FakeHttpCall =
  | { readonly kind: 'listen'; readonly host: string; readonly port: number }
  | { readonly kind: 'answered'; readonly status: number }
  | { readonly kind: 'close' }
  | { readonly kind: 'closed' };

interface Listener {
  readonly host: string;
  readonly port: number;
  readonly handler: HttpHandler;
  /** The requests in flight; `close` waits for them. */
  readonly pending: Set<Promise<unknown>>;
}

/** HTTP in memory: servers bind to it, and a test sends requests and reads the log. */
export class FakeHttp {
  readonly #calls: FakeHttpCall[] = [];
  readonly #listeners = new Set<Listener>();
  #failure: Error | undefined;

  /** Every listen, answer and close, in order. */
  get calls(): readonly FakeHttpCall[] {
    return this.#calls;
  }

  /** The addresses listened on now. */
  get listening(): readonly { readonly host: string; readonly port: number }[] {
    return [...this.#listeners].map(({ host, port }) => ({ host, port }));
  }

  /** The next `listen` rejects with `error`. */
  failListen(error: Error): void {
    this.#failure = error;
  }

  /** Goes in as `deps.createServer`. */
  readonly createServer: CreateHttpServer = (handler): HttpServer => {
    let listener: Listener | undefined;
    return {
      listen: (host, port) => {
        this.#calls.push({ kind: 'listen', host, port });
        const failure = this.#failure ?? this.#taken(port);
        this.#failure = undefined;
        if (failure !== undefined) return Promise.reject(failure);
        listener = { host, port, handler, pending: new Set() };
        this.#listeners.add(listener);
        return Promise.resolve();
      },
      close: async () => {
        this.#calls.push({ kind: 'close' });
        const closing = listener;
        listener = undefined;
        if (closing !== undefined) {
          this.#listeners.delete(closing);
          await Promise.allSettled(closing.pending);
        }
        this.#calls.push({ kind: 'closed' });
      },
    };
  };

  /**
   * Sends one request to whoever listens: `GET /` with no headers and no body unless said.
   * Rejects when nobody listens, and when the handler does.
   */
  request(request: Partial<HttpRequest> = {}): Promise<HttpResponse> {
    const [listener] = this.#listeners;
    if (listener === undefined) return Promise.reject(new Error('connect ECONNREFUSED'));
    const answer = listener
      .handler({ method: 'GET', path: '/', headers: {}, body: '', ...request })
      .then((response) => {
        this.#calls.push({ kind: 'answered', status: response.status });
        return response;
      });
    listener.pending.add(answer);
    return answer;
  }

  #taken(port: number): Error | undefined {
    const taken = this.listening.some((l) => l.port === port);
    return taken ? new Error(`listen EADDRINUSE: ${String(port)}`) : undefined;
  }
}
