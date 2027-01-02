import type { CallOptions } from './call-options.js';
import { ClientConnection } from './client-connection.js';
import type { ClientConfig } from './client-config.js';
import type { ClientDeps } from './client-deps.js';
import { ClientError } from './client-error.js';
import type { ClientState } from './client-state.js';
import { ClientSubscriptions } from './client-subscriptions.js';
import { connectWebSocket } from './connect-web-socket.js';
import { connectionLost } from './connection-lost.js';
import type { Control } from './control.js';
import type { KapsleClient } from './kapsle-client.js';
import type { Method } from './method.js';
import { parseServerFrame } from './parse-server-frame.js';
import { readProofNeed } from './read-proof-need.js';
import type { ServerHello } from './server-hello.js';
import { startTimer } from './start-timer.js';
import type { Value } from './value.js';
import type { WireEvent } from './wire-event.js';
import type { WireRequest } from './wire-request.js';

/** The close code of a wire `v` the api does not speak (33 §12); no reconnect can help. */
const UNSUPPORTED_VERSION = 4426;

/** Default reconnect bounds (33 §3.1). */
const RECONNECT = { minMs: 500, maxMs: 10_000 };

class SessionClient implements KapsleClient {
  readonly #cfg: ClientConfig;
  readonly #deps: Required<ClientDeps>;
  readonly #subscriptions = new ClientSubscriptions();
  readonly #stateListeners = new Set<(s: ClientState) => void>();
  #state: ClientState = 'connecting';
  #hello: ServerHello | null = null;
  #connection: ClientConnection;
  /** Failed attempts since the last server hello. */
  #attempts = 0;
  /** Cancels the wait for the next attempt. `null` when the client does not wait. */
  #cancelWait: (() => void) | null = null;
  #lastId = 0;

  constructor(cfg: ClientConfig, deps: Required<ClientDeps>) {
    this.#cfg = cfg;
    this.#deps = deps;
    this.#connection = this.#connect();
  }

  get state(): ClientState {
    return this.#state;
  }

  get hello(): ServerHello | null {
    return this.#hello;
  }

  get(address: string, opts?: CallOptions): Promise<Value> {
    return this.#request('GET', address, undefined, opts);
  }

  set(address: string, payload: Value, opts?: CallOptions): Promise<Value> {
    return this.#request('SET', address, payload, opts);
  }

  call(address: string, payload?: Value, opts?: CallOptions): Promise<Value> {
    return this.#request('CALL', address, payload, opts);
  }

  subscribe(address: string, on: (e: WireEvent) => void): () => void {
    const { isFirst, remove } = this.#subscriptions.add(address, on);
    if (isFirst && this.#state === 'open') this.#sendSubscribe(address);
    return () => {
      // Without an open session the api has no subscription to end.
      if (remove() && this.#state === 'open') {
        this.#connection.send({ id: this.#nextId(), address, method: 'UNSUBSCRIBE' });
      }
    };
  }

  send(msg: Control): void {
    if (this.#state === 'open') this.#connection.send(msg);
  }

  onState(fn: (s: ClientState) => void): () => void {
    this.#stateListeners.add(fn);
    return () => {
      this.#stateListeners.delete(fn);
    };
  }

  reconnect(): void {
    if (this.#cancelWait === null) return;
    this.#cancelWait();
    this.#attempt();
  }

  close(): void {
    if (this.#state === 'closed') return;
    this.#cancelWait?.();
    this.#cancelWait = null;
    this.#connection.close();
    this.#enter('closed');
  }

  #connect(): ClientConnection {
    const socket = this.#deps.connect(this.#cfg.url);
    const connection = new ClientConnection(socket);
    socket.onOpen(() => {
      if (!connection.isLost) connection.send({ ...this.#cfg.hello?.(), type: 'hello', v: 1 });
    });
    socket.onFrame((frame) => {
      if (!connection.isLost) this.#receive(frame);
    });
    socket.onClose((code) => {
      if (!connection.isLost) this.#lose(code);
    });
    return connection;
  }

  #receive(data: string): void {
    const frame = parseServerFrame(data);
    if (frame === null) return;
    switch (frame.kind) {
      case 'hello':
        this.#open(frame.hello);
        return;
      case 'control':
        this.#cfg.onControl?.(frame.msg);
        return;
      case 'response':
        this.#connection.receive(frame.response);
        return;
      case 'event':
        this.#subscriptions.deliver(frame.event);
        return;
    }
  }

  #open(hello: ServerHello): void {
    this.#hello = hello;
    this.#attempts = 0;
    if (this.#state === 'open') return;
    // Before the listeners hear of it: what they subscribe sends its own SUBSCRIBE.
    for (const address of this.#subscriptions.addresses) this.#sendSubscribe(address);
    this.#enter('open');
  }

  #lose(code: number): void {
    this.#connection.lose();
    this.#subscriptions.forget();
    if (code === UNSUPPORTED_VERSION) {
      this.#enter('closed');
    } else {
      // Scheduled before any callback, so that a `close()` in one cancels it.
      this.#scheduleReconnect();
      if (this.#state === 'open') this.#enter('reconnecting');
    }
    this.#cfg.onClose?.(code);
  }

  /** The wait doubles with each failed attempt, jittered, always within the bounds. */
  #scheduleReconnect(): void {
    const { minMs, maxMs } = this.#cfg.reconnect ?? RECONNECT;
    this.#attempts += 1;
    const ceiling = Math.min(maxMs, minMs * 2 ** this.#attempts);
    const ms = minMs + this.#deps.random() * (ceiling - minMs);
    this.#cancelWait = this.#deps.delay(ms, () => {
      if (this.#state !== 'closed') this.#attempt();
    });
  }

  #attempt(): void {
    this.#cancelWait = null;
    this.#connection = this.#connect();
  }

  #enter(state: ClientState): void {
    this.#state = state;
    for (const listener of this.#stateListeners) listener(state);
  }

  async #request(
    method: Method,
    address: string,
    payload: Value | undefined,
    opts: CallOptions | undefined,
  ): Promise<Value> {
    if (this.#state !== 'open') throw connectionLost();
    // A request stays on its connection, also over `proof`: it is never sent on a later one.
    const connection = this.#connection;
    const request: Omit<WireRequest, 'id'> = {
      address,
      method,
      ...(payload === undefined ? {} : { payload }),
      ...(opts?.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
      ...(opts?.options === undefined ? {} : { options: opts.options }),
    };
    const first = await connection.exchange({ id: this.#nextId(), ...request });
    if (first.ok) return first.body;

    const ask = this.#cfg.proof;
    const need = readProofNeed(first.error, address, method);
    if (ask === undefined || need === null) throw new ClientError(first.error);
    const asked = Promise.resolve()
      .then(() => ask(need))
      .catch(() => {
        throw new ClientError(first.error);
      });
    const proof = await connection.unlessLost(asked);

    const second = await connection.exchange({ id: this.#nextId(), ...request, proof });
    if (second.ok) return second.body;
    throw new ClientError(second.error);
  }

  #sendSubscribe(address: string): void {
    void this.#connection.exchange({ id: this.#nextId(), address, method: 'SUBSCRIBE' }).then(
      (response) => {
        if (!response.ok) this.#subscriptions.refuse(address, { address, error: response.error });
      },
      // Lost with its connection: the next one subscribes again.
      () => undefined,
    );
  }

  #nextId(): string {
    this.#lastId += 1;
    return String(this.#lastId);
  }
}

/** Connects to a WS API and keeps the session, also over reconnects (33 §3.1). */
export function createClient(cfg: ClientConfig, deps?: ClientDeps): KapsleClient {
  return new SessionClient(cfg, {
    connect: connectWebSocket,
    delay: startTimer,
    random: Math.random,
    ...deps,
  });
}
