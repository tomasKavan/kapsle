import { ClientError, createClient } from '@kapsle/client';
import type { KapsleClient, Value, WireEvent } from '@kapsle/client';

import type { DutEvents } from './dut-events.js';

/** Our own choice: a DUT that starts is found soon after it answers. */
const RECONNECT = { minMs: 200, maxMs: 2_000 };

/** Our own choice: what an answer may need beyond the time limit of the API itself. */
const ANSWER_MARGIN_MS = 5_000;

interface Subscription {
  readonly address: string;
  readonly on: (event: WireEvent) => void;
}

/**
 * The WS API of one DUT, over restarts and power cuts. After a power cut the old connection looks
 * open and is silent; a call without an answer then replaces it, with its subscriptions.
 */
export class DutApi {
  readonly #url: string;
  readonly #deadlineMs: number;
  /** Each with its end on the client of now. */
  readonly #subscriptions = new Map<Subscription, () => void>();
  #client: KapsleClient | undefined;
  #isClosed = false;

  /** @param deadlineMs how long a call waits for the API to answer */
  constructor(url: string, deadlineMs: number) {
    this.#url = url;
    this.#deadlineMs = deadlineMs;
  }

  /** Asks again when the connection ends before the answer: a read may be repeated. */
  async get(address: string): Promise<Value> {
    const end = this.#end();
    for (;;) {
      const client = await this.#open(end);
      try {
        return await this.#answer(client, client.get(address));
      } catch (error) {
        if (!isConnectionLost(error)) throw error;
      }
    }
  }

  async set(address: string, value: Value): Promise<Value> {
    const client = await this.#open(this.#end());
    return this.#answer(client, client.set(address, value));
  }

  /** Is not sent again when the connection ends before the answer: the method may have run. */
  async call(address: string, payload?: Value, timeoutMs?: number): Promise<Value> {
    const client = await this.#open(this.#end());
    const answer = client.call(address, payload, timeoutMs === undefined ? {} : { timeoutMs });
    return this.#answer(client, answer, timeoutMs);
  }

  async subscribe(address: string): Promise<DutEvents> {
    const end = this.#end();
    let newest: WireEvent | undefined;
    let arrived: (event: WireEvent) => void = () => undefined;
    const first = new Promise<WireEvent>((resolve) => {
      arrived = resolve;
    });
    const subscription: Subscription = {
      address,
      on: (event) => {
        newest = event;
        arrived(event);
      },
    };

    const client = await this.#open(end);
    this.#subscriptions.set(subscription, client.subscribe(address, subscription.on));
    try {
      const { error } = await this.#firstEvent(first, end);
      if (error !== undefined) throw new ClientError(error);
    } catch (error) {
      this.#subscriptions.get(subscription)?.();
      this.#subscriptions.delete(subscription);
      throw error;
    }
    return { last: () => newest?.value };
  }

  /** Replaces the connection, and resolves once the API answers on the new one. */
  async reconnect(): Promise<void> {
    if (this.#client !== undefined) this.#replace(this.#client);
    await this.#open(this.#end());
  }

  /** For good: every later call rejects. */
  close(): void {
    this.#isClosed = true;
    this.#client?.close();
    this.#subscriptions.clear();
  }

  #end(): number {
    return performance.now() + this.#deadlineMs;
  }

  /** The client, once its session is open. */
  async #open(end: number): Promise<KapsleClient> {
    for (;;) {
      if (this.#isClosed) throw new Error(`the connection to ${this.#url} was closed`);
      const client = (this.#client ??= this.#connect());
      if (client.state === 'open') return client;
      if (client.state === 'closed') {
        throw new Error(`${this.#url} does not speak the wire version of this client`);
      }
      const left = end - performance.now();
      if (left <= 0) {
        throw new Error(`${this.#url} did not answer within ${String(this.#deadlineMs)} ms`);
      }
      await stateChange(client, left);
    }
  }

  #connect(): KapsleClient {
    const client = createClient({ url: this.#url, reconnect: RECONNECT });
    for (const subscription of this.#subscriptions.keys()) {
      const { address, on } = subscription;
      this.#subscriptions.set(subscription, client.subscribe(address, on));
    }
    return client;
  }

  /** What still waits on `client` rejects with `connection-lost`. */
  #replace(client: KapsleClient): void {
    if (client !== this.#client || this.#isClosed) return;
    client.close();
    this.#client = this.#connect();
  }

  async #answer<T>(client: KapsleClient, answer: Promise<T>, timeoutMs?: number): Promise<T> {
    const timer = setTimeout(
      () => {
        this.#replace(client);
      },
      answerMs(client, timeoutMs),
    );
    try {
      return await answer;
    } finally {
      clearTimeout(timer);
    }
  }

  async #firstEvent(first: Promise<WireEvent>, end: number): Promise<WireEvent> {
    for (;;) {
      const client = await this.#open(end);
      const event = await within(first, answerMs(client));
      if (event !== undefined) return event;
      this.#replace(client);
    }
  }
}

/** The API ends a request by itself after `timeoutMs`, or its default time limit (33 §2, §5). */
function answerMs(client: KapsleClient, timeoutMs?: number): number {
  return (timeoutMs ?? client.hello?.limits.defaultTimeoutMs ?? 0) + ANSWER_MARGIN_MS;
}

/** Resolves when the state changes, or after `ms`. */
async function stateChange(client: KapsleClient, ms: number): Promise<void> {
  let remove = (): void => undefined;
  const change = new Promise<void>((resolve) => {
    remove = client.onState(() => {
      resolve();
    });
  });
  await within(change, ms);
  remove();
}

/** `undefined` after `ms`. */
function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      resolve(undefined);
    }, ms);
    void work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
    });
  });
}

/** The client's own error, not one of the API (33 §3.1). */
function isConnectionLost(error: unknown): boolean {
  return (
    error instanceof ClientError &&
    error.error.kind === 'ws' &&
    'code' in error.error &&
    error.error.code === 'connection-lost'
  );
}
