/** One request, its body read whole. */
export interface HttpRequest {
  readonly method: string;
  /** The path with its query, e.g. `/setup`. */
  readonly path: string;
  /** Names are lower case. `host` is what the browser asked for (03 §7). */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** The answer to one {@link HttpRequest}. */
export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** Answers one request. */
export type HttpHandler = (request: HttpRequest) => Promise<HttpResponse>;

/** A plain HTTP listener, the api's only way to the network. */
export interface HttpServer {
  /** Rejects when the address cannot be bound. */
  listen(host: string, port: number): Promise<void>;
  /**
   * Takes no new requests. Resolves once those in flight are answered, so a reload never cuts
   * off the answer of `POST /setup` (03 §6.3).
   */
  close(): Promise<void>;
}

/** Makes a server that is not listening yet. */
export type CreateHttpServer = (handler: HttpHandler) => HttpServer;
