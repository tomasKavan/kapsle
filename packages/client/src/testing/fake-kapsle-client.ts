import { addressCovers } from '../address-covers.js';
import type { CallOptions } from '../call-options.js';
import { ClientError } from '../client-error.js';
import type { ClientState } from '../client-state.js';
import { connectionLost } from '../connection-lost.js';
import type { Control } from '../control.js';
import type { KapsleClient } from '../kapsle-client.js';
import type { ServerHello } from '../server-hello.js';
import type { Value } from '../value.js';
import type { WireEvent } from '../wire-event.js';

type Op = 'get' | 'set' | 'call';
type Reply = Value | ClientError | ((arg: Value) => Value | ClientError);

/** One call of the interface. */
interface FakeRequest {
  readonly op: Op | 'subscribe' | 'unsubscribe';
  readonly address: string;
  readonly payload?: Value;
  readonly opts?: CallOptions;
}

interface Subscription {
  readonly address: string;
  readonly on: (e: WireEvent) => void;
  /** Addresses it already has an event of since it last asked for the current values. */
  readonly heard: Set<string>;
}

/**
 * A scripted `KapsleClient` with one rule of the real one: a subscription starts with the current
 * value (33 §13.1). The current value of an address is the last `get` answer or `push`.
 */
export class FakeKapsleClient implements KapsleClient {
  readonly #hello: ServerHello;
  #state: ClientState = 'open';
  #reconnects = 0;
  readonly #replies = new Map<string, Map<Op, Reply>>();
  readonly #current = new Map<string, Reply>();
  readonly #requests: FakeRequest[] = [];
  readonly #sent: Control[] = [];
  readonly #subscriptions = new Set<Subscription>();
  readonly #inFlight = new Set<(reason: ClientError) => void>();
  readonly #stateListeners = new Set<(s: ClientState) => void>();

  constructor(opts?: { hello?: Partial<ServerHello> }) {
    this.#hello = {
      type: 'hello',
      v: 1,
      apiId: 'ws',
      kapsleVersion: '0.0.0',
      session: 'fake-session',
      limits: {
        maxMessageBytes: 2 ** 20,
        maxSubscriptions: 10_000,
        defaultTimeoutMs: 5_000,
        maxTimeoutMs: 600_000,
      },
      ...opts?.hello,
    };
  }

  get state(): ClientState {
    return this.#state;
  }

  get hello(): ServerHello {
    return this.#hello;
  }

  /** Every call of the interface, in order. */
  get requests(): readonly FakeRequest[] {
    return this.#requests;
  }

  /** The addresses with a live subscription, each once. */
  get subscriptions(): readonly string[] {
    return [...new Set([...this.#subscriptions].map((s) => s.address))];
  }

  /** How often `reconnect()` was called. */
  get reconnects(): number {
    return this.#reconnects;
  }

  /** What `send` sent, in order: nothing while not `open`. */
  get sent(): readonly Control[] {
    return this.#sent;
  }

  /** What the api says to `op` on `address` from now on. A function gets the payload, or `null`. */
  answer(address: string, op: Op, reply: Reply): void {
    const replies = this.#replies.get(address) ?? new Map<Op, Reply>();
    this.#replies.set(address, replies.set(op, reply));
    if (op === 'get') this.#current.set(address, reply);
  }

  /** An event to every subscriber that covers `address`; none hears it while not `open`. */
  push(address: string, value: Value, seq?: number): void {
    this.#current.set(address, value);
    if (this.#state !== 'open') return;
    const event: WireEvent = { address, value, ...(seq === undefined ? {} : { seq }) };
    for (const subscription of this.#subscriptions) {
      if (!addressCovers(subscription.address, address)) continue;
      subscription.heard.add(address);
      subscription.on(event);
    }
  }

  /** The connection is lost: `reconnecting`, and what is in flight rejects. */
  drop(): void {
    if (this.#state !== 'closed') this.#lose('reconnecting');
  }

  /** `open` again; each live subscription gets the current value first. */
  restore(): void {
    if (this.#state !== 'reconnecting') return;
    this.#enter('open');
    for (const subscription of this.#subscriptions) this.#start(subscription);
  }

  get(address: string, opts?: CallOptions): Promise<Value> {
    return this.#request('get', address, undefined, opts);
  }

  set(address: string, payload: Value, opts?: CallOptions): Promise<Value> {
    return this.#request('set', address, payload, opts);
  }

  call(address: string, payload?: Value, opts?: CallOptions): Promise<Value> {
    return this.#request('call', address, payload, opts);
  }

  subscribe(address: string, on: (e: WireEvent) => void): () => void {
    this.#requests.push({ op: 'subscribe', address });
    const subscription: Subscription = { address, on, heard: new Set() };
    this.#subscriptions.add(subscription);
    if (this.#state === 'open') this.#start(subscription);
    return () => {
      if (this.#subscriptions.delete(subscription)) {
        this.#requests.push({ op: 'unsubscribe', address });
      }
    };
  }

  send(msg: Control): void {
    if (this.#state === 'open') this.#sent.push(msg);
  }

  onState(fn: (s: ClientState) => void): () => void {
    this.#stateListeners.add(fn);
    return () => {
      this.#stateListeners.delete(fn);
    };
  }

  /** Only counted: `restore()` brings the connection back. */
  reconnect(): void {
    this.#reconnects += 1;
  }

  close(): void {
    if (this.#state !== 'closed') this.#lose('closed');
  }

  #request(op: Op, address: string, payload?: Value, opts?: CallOptions): Promise<Value> {
    this.#requests.push({
      op,
      address,
      ...(payload === undefined ? {} : { payload }),
      ...(opts === undefined ? {} : { opts }),
    });
    if (this.#state !== 'open') return Promise.reject(connectionLost());
    // After a `push`, a `get` needs no answer of its own: the current value is one.
    const reply =
      op === 'get' && this.#current.has(address)
        ? this.#current.get(address)
        : this.#replies.get(address)?.get(op);
    if (reply === undefined) {
      return Promise.reject(new Error(`FakeKapsleClient: no answer for ${op} ${address}`));
    }
    return new Promise((resolve, reject) => {
      const answer = resolveReply(reply, payload ?? null);
      this.#inFlight.add(reject);
      // A response arrives later, so `drop()` can still lose it.
      void Promise.resolve().then(() => {
        if (!this.#inFlight.delete(reject)) return;
        if (answer instanceof ClientError) reject(answer);
        else resolve(answer);
      });
    });
  }

  /** Sends a subscription the current value of each address it covers, as the api's read. */
  #start(subscription: Subscription): void {
    subscription.heard.clear();
    void Promise.resolve().then(() => {
      for (const [address, reply] of this.#current) {
        if (this.#state !== 'open' || !this.#subscriptions.has(subscription)) return;
        if (!addressCovers(subscription.address, address)) continue;
        if (subscription.heard.has(address)) continue;
        const answer = resolveReply(reply, null);
        subscription.on(
          answer instanceof ClientError
            ? { address, error: answer.error }
            : { address, value: answer },
        );
      }
    });
  }

  #lose(state: 'reconnecting' | 'closed'): void {
    const inFlight = [...this.#inFlight];
    this.#inFlight.clear();
    this.#enter(state);
    for (const reject of inFlight) reject(connectionLost());
  }

  #enter(state: ClientState): void {
    if (this.#state === state) return;
    this.#state = state;
    for (const listener of this.#stateListeners) listener(state);
  }
}

function resolveReply(reply: Reply, arg: Value): Value | ClientError {
  return typeof reply === 'function' ? reply(arg) : reply;
}
