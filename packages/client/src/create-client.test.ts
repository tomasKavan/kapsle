import { describe, expect, it } from 'vitest';

import type { ClientConfig } from './client-config.js';
import { ClientError } from './client-error.js';
import type { ClientSocket } from './client-socket.js';
import type { ClientState } from './client-state.js';
import type { Control } from './control.js';
import { createClient } from './create-client.js';
import type { KapsleClient } from './kapsle-client.js';
import type { ProofNeed } from './proof-need.js';
import type { ServerHello } from './server-hello.js';
import type { Value } from './value.js';
import type { WireError } from './wire-error.js';
import type { WireEvent } from './wire-event.js';
import type { WireProof } from './wire-proof.js';

type Frame = Readonly<Record<string, Value>>;

const URL = 'wss://node.test/ws';
const RO = 'ONB:2.unipi.ro.04';
const DI = 'ONB:2.unipi.di.01';

/** Lets every pending promise run. No clock is involved. */
async function flush(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

/** The server's side of one connection. */
class FakeSocket implements ClientSocket {
  /** Every frame the client sent, parsed. */
  readonly sent: Frame[] = [];
  closedByClient = false;
  #isOpen = false;
  #isClosed = false;
  #onOpen: () => void = () => undefined;
  #onFrame: (frame: string) => void = () => undefined;
  #onClose: (code: number) => void = () => undefined;

  send(frame: string): void {
    // As a `WebSocket` that is still connecting.
    if (!this.#isOpen) throw new Error('FakeSocket: send on a socket that is not open');
    const parsed: unknown = JSON.parse(frame);
    if (!isFrame(parsed)) throw new Error(`FakeSocket: not a message: ${frame}`);
    this.sent.push(parsed);
  }

  close(code?: number): void {
    this.closedByClient = true;
    // A real socket reports its close later.
    void Promise.resolve().then(() => {
      this.lose(code ?? 1005);
    });
  }

  onOpen(cb: () => void): void {
    this.#onOpen = cb;
  }

  onFrame(cb: (frame: string) => void): void {
    this.#onFrame = cb;
  }

  onClose(cb: (code: number) => void): void {
    this.#onClose = cb;
  }

  open(): void {
    this.#isOpen = true;
    this.#onOpen();
  }

  receive(message: object): void {
    this.#onFrame(JSON.stringify(message));
  }

  lose(code: number): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    this.#isOpen = false;
    this.#onClose(code);
  }

  /** The requests among the frames, of one method or of all. */
  requests(method?: string): Frame[] {
    return this.sent.filter(
      (frame) => 'method' in frame && (method === undefined || frame['method'] === method),
    );
  }

  lastRequest(): Frame {
    const request = this.requests().at(-1);
    if (request === undefined) throw new Error('FakeSocket: no request was sent');
    return request;
  }

  ok(request: Frame, body: Value): void {
    this.receive({ re: request['id'], ok: true, body });
  }

  fail(request: Frame, error: object): void {
    this.receive({ re: request['id'], ok: false, error });
  }
}

function isFrame(value: unknown): value is Frame {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function serverHello(session = 's-1'): ServerHello {
  return {
    type: 'hello',
    v: 1,
    apiId: 'ws',
    kapsleVersion: '1.0.0',
    session,
    limits: {
      maxMessageBytes: 1_048_576,
      maxSubscriptions: 10_000,
      defaultTimeoutMs: 5_000,
      maxTimeoutMs: 600_000,
    },
  };
}

interface Timer {
  readonly ms: number;
  readonly then: () => void;
}

interface Setup {
  readonly client: KapsleClient;
  readonly sockets: FakeSocket[];
  readonly urls: string[];
  /** The delays that are waiting. */
  readonly timers: Set<Timer>;
  /** The newest socket. */
  socket(): FakeSocket;
  /** Opens the newest socket and sends the server hello. */
  open(session?: string): Promise<FakeSocket>;
  /** Ends the one delay that is waiting and returns how long it was. */
  tick(): Promise<number>;
  /** After a loss: waits the delay out and opens the new connection. */
  reconnect(session?: string): Promise<FakeSocket>;
}

function setup(cfg: Partial<ClientConfig> = {}, random: () => number = () => 0.5): Setup {
  const sockets: FakeSocket[] = [];
  const urls: string[] = [];
  const timers = new Set<Timer>();
  const client = createClient(
    { url: URL, ...cfg },
    {
      connect: (url) => {
        const socket = new FakeSocket();
        urls.push(url);
        sockets.push(socket);
        return socket;
      },
      delay: (ms, then) => {
        const timer = { ms, then };
        timers.add(timer);
        return () => {
          timers.delete(timer);
        };
      },
      random,
    },
  );
  const socket = (): FakeSocket => {
    const newest = sockets.at(-1);
    if (newest === undefined) throw new Error('the client has not connected');
    return newest;
  };
  const open = async (session?: string): Promise<FakeSocket> => {
    await flush();
    socket().open();
    await flush();
    socket().receive(serverHello(session));
    await flush();
    return socket();
  };
  const tick = async (): Promise<number> => {
    await flush();
    const [timer, ...rest] = [...timers];
    if (timer === undefined || rest.length > 0) {
      throw new Error(`expected one waiting delay, found ${String(timers.size)}`);
    }
    timers.delete(timer);
    timer.then();
    await flush();
    return timer.ms;
  };
  const reconnect = async (session?: string): Promise<FakeSocket> => {
    await tick();
    return open(session);
  };
  return { client, sockets, urls, timers, socket, open, tick, reconnect };
}

/** A client with its session open. */
async function opened(cfg: Partial<ClientConfig> = {}): Promise<Setup & { first: FakeSocket }> {
  const s = setup(cfg);
  return { ...s, first: await s.open() };
}

interface Outcome {
  done: boolean;
  value?: Value;
  error?: unknown;
}

/** How a request stands, readable without waiting for it. */
function watch(request: Promise<Value>): Outcome {
  const outcome: Outcome = { done: false };
  request.then(
    (value) => {
      outcome.done = true;
      outcome.value = value;
    },
    (error: unknown) => {
      outcome.done = true;
      outcome.error = error;
    },
  );
  return outcome;
}

/** The `WireError` a request was rejected with. */
function rejection(outcome: Outcome): WireError {
  expect(outcome.done).toBe(true);
  if (!(outcome.error instanceof ClientError)) {
    throw new Error(`expected a ClientError, got ${String(outcome.error)}`);
  }
  return outcome.error.error;
}

const CONNECTION_LOST = { kind: 'ws', code: 'connection-lost' };

/** A subscriber that keeps what it got. */
function subscriber(client: KapsleClient, address: string) {
  const events: WireEvent[] = [];
  const off = client.subscribe(address, (event) => {
    events.push(event);
  });
  return { events, off };
}

describe('[33 §3.1] createClient: session', () => {
  it('[33 §3.1] connects to url and sends the hello first, on each connection', async () => {
    let lang = 'cs';
    const s = setup({ hello: () => ({ lang }) });

    const first = await s.open();
    lang = 'de';
    first.lose(1001);
    const second = await s.reconnect();

    expect(s.urls).toEqual([URL, URL]);
    expect(first.sent[0]).toMatchObject({ type: 'hello', v: 1, lang: 'cs' });
    expect(second.sent[0]).toMatchObject({ type: 'hello', v: 1, lang: 'de' });
  });

  it('[33 §3.1] is connecting until the first server hello, also over failed attempts', async () => {
    const s = setup();
    await flush();
    expect(s.client.state).toBe('connecting');
    expect(s.client.hello).toBeNull();

    s.socket().lose(1006);
    await s.tick();
    expect(s.client.state).toBe('connecting');
    s.socket().open();
    await flush();
    s.socket().lose(1006);
    await flush();

    expect(s.client.state).toBe('connecting');
    expect(s.client.hello).toBeNull();
  });

  it('[33 §3.1] opens with the server hello, and a later one replaces it', async () => {
    const s = setup();
    const states: ClientState[] = [];
    const removed: ClientState[] = [];
    s.client.onState((state) => states.push(state));
    const off = s.client.onState((state) => removed.push(state));

    const first = await s.open('s-1');
    expect(s.client.state).toBe('open');
    expect(s.client.hello).toStrictEqual(serverHello('s-1'));

    off();
    first.lose(1001);
    await s.reconnect('s-2');

    expect(s.client.hello).toStrictEqual(serverHello('s-2'));
    expect(states).toEqual(['open', 'reconnecting', 'open']);
    expect(removed).toEqual(['open']);
  });

  it('[33 §3.1] gives the other control messages to onControl, also before the hello', async () => {
    const heard: unknown[] = [];
    const s = setup({ onControl: (msg) => heard.push(msg) });
    await flush();
    s.socket().open();
    await flush();

    s.socket().receive({ type: 'auth_required' });
    await flush();
    expect(heard).toContainEqual({ type: 'auth_required' });
    expect(s.client.state).toBe('connecting');

    s.socket().receive(serverHello());
    s.socket().receive({ type: 'auth_ok', exp: 5 });
    await flush();
    expect(heard).toContainEqual({ type: 'auth_ok', exp: 5 });
  });

  it('[33 §13] is closed after close code 4426 and does not connect again', async () => {
    const codes: number[] = [];
    const s = setup({ onClose: (code) => codes.push(code) });
    await flush();
    s.socket().open();
    await flush();

    s.socket().receive({ type: 'unsupported', v: [2] });
    s.socket().lose(4426);
    await flush();

    expect(s.client.state).toBe('closed');
    expect(codes).toEqual([4426]);
    expect(s.timers.size).toBe(0);
    expect(s.sockets).toHaveLength(1);
  });

  it.each([4401, 4403, 1001, 4429])('[33 §13] reconnects after close code %i', async (code) => {
    const codes: number[] = [];
    const s = await opened({ onClose: (heard) => codes.push(heard) });

    s.first.lose(code);
    await flush();

    expect(codes).toEqual([code]);
    expect(s.client.state).toBe('reconnecting');
    await s.reconnect();
    expect(s.sockets).toHaveLength(2);
    expect(s.client.state).toBe('open');
  });

  /** The waits before `count` attempts that all fail. */
  async function waits(s: Setup, count: number): Promise<number[]> {
    await flush();
    const ms: number[] = [];
    for (let i = 0; i < count; i += 1) {
      s.socket().lose(1006);
      ms.push(await s.tick());
    }
    return ms;
  }

  it.each([
    { name: 'given', reconnect: { minMs: 100, maxMs: 2_000 }, min: 100, max: 2_000 },
    { name: 'default', reconnect: undefined, min: 500, max: 10_000 },
  ])('[33 §3.1] each retry waits within the $name bounds', async ({ reconnect, min, max }) => {
    for (const random of [0, 0.5, 0.999999]) {
      const s = setup(reconnect === undefined ? {} : { reconnect }, () => random);

      for (const ms of await waits(s, 30)) {
        expect(ms).toBeGreaterThanOrEqual(min);
        expect(ms).toBeLessThanOrEqual(max);
      }
      expect(s.sockets).toHaveLength(31);
    }
  });

  it('[33 §3.1] the retry waits are jittered', async () => {
    const low = await waits(
      setup({}, () => 0.1),
      10,
    );
    const high = await waits(
      setup({}, () => 0.9),
      10,
    );

    expect(low).not.toEqual(high);
  });

  it('[33 §3.1] close() rejects what is in flight and does not reconnect', async () => {
    const s = await opened();
    const states: ClientState[] = [];
    s.client.onState((state) => states.push(state));
    const request = watch(s.client.get(RO));

    s.client.close();
    await flush();

    expect(rejection(request)).toStrictEqual(CONNECTION_LOST);
    expect(s.client.state).toBe('closed');
    expect(states).toEqual(['closed']);
    expect(s.first.closedByClient).toBe(true);
    expect(s.timers.size).toBe(0);
    expect(s.sockets).toHaveLength(1);
  });

  it('[33 §3.1] close() while waiting to reconnect stops the reconnect', async () => {
    const s = await opened();
    s.first.lose(1001);
    await flush();

    s.client.close();
    for (const timer of s.timers) timer.then();
    await flush();

    expect(s.client.state).toBe('closed');
    expect(s.sockets).toHaveLength(1);
  });
});

describe('[33 §3.1] createClient: reconnect()', () => {
  /** Ends every delay that was not cancelled. */
  async function endWaits(s: Setup): Promise<void> {
    for (const timer of [...s.timers]) {
      s.timers.delete(timer);
      timer.then();
    }
    await flush();
  }

  /** A client that lost its session and waits for the next attempt. */
  async function waiting(): Promise<Setup> {
    const s = await opened();
    s.first.lose(1001);
    await flush();
    expect(s.timers.size).toBe(1);
    expect(s.sockets).toHaveLength(1);
    return s;
  }

  it('[33 §13] during the wait after a lost session it connects at once', async () => {
    const s = await waiting();

    s.client.reconnect();
    await flush();
    expect(s.urls).toEqual([URL, URL]);
    expect(s.client.state).toBe('reconnecting');

    await s.open('s-2');
    expect(s.client.state).toBe('open');
    expect(s.client.hello).toStrictEqual(serverHello('s-2'));
  });

  it('[33 §13] during the wait before the first server hello it connects at once', async () => {
    const s = setup();
    await flush();
    s.socket().lose(1006);
    await flush();
    expect(s.sockets).toHaveLength(1);

    s.client.reconnect();
    await flush();
    expect(s.sockets).toHaveLength(2);
    expect(s.client.state).toBe('connecting');

    await s.open();
    expect(s.client.state).toBe('open');
  });

  it('[33 §13] the ended wait makes no second connection', async () => {
    const s = await waiting();

    s.client.reconnect();
    await endWaits(s);
    expect(s.sockets).toHaveLength(2);

    await s.open();
    await endWaits(s);
    expect(s.sockets).toHaveLength(2);
    expect(s.client.state).toBe('open');
  });

  it('[33 §13] when that attempt fails the next waits are those without reconnect()', async () => {
    /** The waits after five failed attempts; `reconnect()` ends the one at `ended`. */
    const waits = async (ended?: number): Promise<number[]> => {
      const s = setup({ reconnect: { minMs: 100, maxMs: 100_000 } });
      await flush();
      const ms: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        s.socket().lose(1006);
        await flush();
        if (i === ended) {
          s.client.reconnect();
          await flush();
        } else {
          ms.push(await s.tick());
        }
        expect(s.sockets).toHaveLength(i + 2);
      }
      return ms;
    };
    const alone = await waits();
    // otherwise a wait that starts again from `minMs` would not show
    expect(new Set(alone).size).toBe(5);

    await expect(waits(2)).resolves.toEqual(alone.filter((_, i) => i !== 2));
  });

  it('[33 §13] when open it makes no connection and the session stays', async () => {
    const s = await opened();
    const states: ClientState[] = [];
    s.client.onState((state) => states.push(state));
    const request = watch(s.client.get(RO));
    await flush();

    s.client.reconnect();
    await endWaits(s);

    expect(s.sockets).toHaveLength(1);
    expect(s.first.closedByClient).toBe(false);
    expect(states).toEqual([]);
    s.first.ok(s.first.lastRequest(), true);
    await flush();
    expect(request.value).toBe(true);
  });

  it.each([
    {
      name: 'after close()',
      end: (s: Setup) => {
        s.client.close();
      },
    },
    {
      name: 'after close() during a wait',
      end: (s: Setup) => {
        s.socket().lose(1001);
        expect(s.timers.size).toBe(1);
        s.client.close();
      },
    },
    {
      name: 'after close code 4426',
      end: (s: Setup) => {
        s.socket().lose(4426);
      },
    },
  ])('[33 §13] when closed it makes no connection: $name', async ({ end }) => {
    const s = await opened();
    end(s);
    await flush();
    expect(s.client.state).toBe('closed');

    s.client.reconnect();
    await endWaits(s);

    expect(s.sockets).toHaveLength(1);
    expect(s.client.state).toBe('closed');
  });

  it.each([
    { name: 'before the socket opens', isSocketOpen: false },
    { name: 'between its open and the server hello', isSocketOpen: true },
  ])('[33 §13] during an attempt it makes no connection: $name', async ({ isSocketOpen }) => {
    const s = await waiting();
    await s.tick();
    if (isSocketOpen) s.socket().open();
    await flush();

    s.client.reconnect();
    await endWaits(s);

    expect(s.sockets).toHaveLength(2);
    expect(s.socket().closedByClient).toBe(false);
    if (!isSocketOpen) s.socket().open();
    await flush();
    s.socket().receive(serverHello('s-2'));
    await flush();
    expect(s.client.state).toBe('open');
  });

  it('[33 §3.1] a second call right after the first makes no second connection', async () => {
    const s = await waiting();

    s.client.reconnect();
    s.client.reconnect();
    await endWaits(s);

    expect(s.sockets).toHaveLength(2);
  });

  it('[33 §3.1] called by a listener that hears `reconnecting` it makes one connection', async () => {
    const s = await opened();
    s.client.onState((state) => {
      if (state === 'reconnecting') s.client.reconnect();
    });

    s.first.lose(1001);
    await flush();
    expect(s.sockets).toHaveLength(2);
    await endWaits(s);
    expect(s.sockets).toHaveLength(2);

    await s.open();
    expect(s.client.state).toBe('open');
  });
});

describe('[33 §3.1] createClient: send()', () => {
  const SET_LANG: Control = { type: 'setLang', lang: ['cs', 'en'] };

  /** What the client sent on `socket` after its hello. */
  function afterHello(socket: FakeSocket): Frame[] {
    expect(socket.sent[0]).toMatchObject({ type: 'hello' });
    return socket.sent.slice(1);
  }

  it('[33 §13] when open it sends the message as it is, in one frame', async () => {
    const s = await opened();

    s.client.send(SET_LANG);
    await flush();

    expect(afterHello(s.first)).toStrictEqual([SET_LANG]);
  });

  it.each([
    { name: 'before the socket opens', isSocketOpen: false },
    { name: 'between its open and the server hello', isSocketOpen: true },
  ])('[33 §13] when connecting it sends nothing, also not later: $name', async (attempt) => {
    const s = setup();
    await flush();
    if (attempt.isSocketOpen) s.socket().open();
    await flush();
    expect(s.client.state).toBe('connecting');

    s.client.send(SET_LANG);
    await flush();
    if (!attempt.isSocketOpen) s.socket().open();
    await flush();
    expect(afterHello(s.socket())).toEqual([]);
    s.socket().receive(serverHello());
    await flush();

    expect(s.client.state).toBe('open');
    expect(afterHello(s.socket())).toEqual([]);
  });

  it('[33 §13] during the wait to reconnect it sends nothing, also not later', async () => {
    const s = await opened();
    s.first.lose(1001);
    await flush();
    expect(s.client.state).toBe('reconnecting');

    s.client.send(SET_LANG);
    const second = await s.reconnect('s-2');

    expect(s.client.state).toBe('open');
    expect(afterHello(s.first)).toEqual([]);
    expect(afterHello(second)).toEqual([]);
  });

  it.each([
    { name: 'before the socket opens', isSocketOpen: false },
    { name: 'between its open and the server hello', isSocketOpen: true },
  ])('[33 §13] during a reconnect it sends nothing, also not later: $name', async (attempt) => {
    const s = await opened();
    s.first.lose(1001);
    await s.tick();
    if (attempt.isSocketOpen) s.socket().open();
    await flush();
    expect(s.client.state).toBe('reconnecting');

    s.client.send(SET_LANG);
    await flush();
    if (!attempt.isSocketOpen) s.socket().open();
    await flush();
    s.socket().receive(serverHello('s-2'));
    await flush();

    expect(s.client.state).toBe('open');
    expect(s.sockets).toHaveLength(2);
    expect(afterHello(s.first)).toEqual([]);
    expect(afterHello(s.socket())).toEqual([]);
  });

  it.each([
    {
      name: 'after close()',
      end: (s: Setup) => {
        s.client.close();
      },
    },
    {
      name: 'after close code 4426',
      end: (s: Setup) => {
        s.socket().lose(4426);
      },
    },
  ])('[33 §13] when closed it sends nothing: $name', async ({ end }) => {
    const s = await opened();
    end(s);
    expect(s.client.state).toBe('closed');

    // at once: after close() the socket has not reported its close yet
    s.client.send(SET_LANG);
    await flush();
    s.client.send(SET_LANG);
    await flush();

    expect(afterHello(s.first)).toEqual([]);
    expect(s.sockets).toHaveLength(1);
  });

  it('[33 §3.1] after a reconnect it sends on the new connection, once', async () => {
    const s = await opened();
    s.first.lose(1001);
    const second = await s.reconnect('s-2');

    s.client.send(SET_LANG);
    await flush();

    expect(afterHello(s.first)).toEqual([]);
    expect(afterHello(second)).toStrictEqual([SET_LANG]);
  });

  it('[33 §3.1] the answer of the extension comes to onControl', async () => {
    const heard: Control[] = [];
    const s = await opened({ onControl: (msg) => heard.push(msg) });
    const answer: Control = { type: 'lang', lang: ['cs', 'en'] };

    s.client.send(SET_LANG);
    await flush();
    expect(heard).toEqual([]);
    s.first.receive(answer);
    await flush();

    expect(heard).toStrictEqual([answer]);
  });
});

describe('[33 §3.1] createClient: requests', () => {
  it('[33 §3.1] get, set and call send GET, SET and CALL with unique ids', async () => {
    const s = await opened();

    void s.client.get(RO, { options: { returnFields: '*' } }).catch(() => undefined);
    void s.client.set(RO, true, { timeoutMs: 3_000 }).catch(() => undefined);
    void s.client.call('ONB:2.unipi.reboot', { force: true }).catch(() => undefined);
    void s.client.call('ONB:2.unipi.reboot').catch(() => undefined);
    await flush();

    const id: unknown = expect.any(String);
    expect(s.first.requests()).toStrictEqual([
      { id, address: RO, method: 'GET', options: { returnFields: '*' } },
      { id, address: RO, method: 'SET', payload: true, timeoutMs: 3_000 },
      { id, address: 'ONB:2.unipi.reboot', method: 'CALL', payload: { force: true } },
      { id, address: 'ONB:2.unipi.reboot', method: 'CALL' },
    ]);
    expect(new Set(s.first.requests().map((r) => r['id'])).size).toBe(4);
  });

  it('[33 §3.1] matches responses by id in any order', async () => {
    const s = await opened();
    const one = watch(s.client.get(DI));
    const two = watch(s.client.get(RO));
    await flush();
    const [first, second] = s.first.requests();
    if (first === undefined || second === undefined) throw new Error('two requests expected');

    s.first.ok(second, 2);
    await flush();
    expect(one.done).toBe(false);
    expect(two.value).toBe(2);

    s.first.ok(first, 1);
    await flush();
    expect(one.value).toBe(1);
  });

  it('[33 §3.1] set resolves with the echo of the driver and not before it', async () => {
    const s = await opened();
    const request = watch(s.client.set('ONB:2.unipi.ao.01', 5.004));
    await flush();

    s.first.receive({ address: 'ONB:2.unipi.ao.01', seq: 1, value: 5.004 });
    await flush();
    expect(request.done).toBe(false);

    s.first.ok(s.first.lastRequest(), 5);
    await flush();
    expect(request.value).toBe(5);
  });

  it.each([
    {
      kind: 'domain-error',
      domainErrorKind: 'out-of-range',
      detail: 'too high',
      info: { max: 10 },
    },
    { kind: 'ws', code: 'duplicate-id' },
  ])('[33 §3.1] rejects with a ClientError that carries the $kind error', async (error) => {
    const s = await opened();
    const request = watch(s.client.set(RO, true));
    await flush();

    s.first.fail(s.first.lastRequest(), error);
    await flush();

    expect(rejection(request)).toStrictEqual(error);
  });

  it('[33 §3.1] a lost connection rejects what is in flight; nothing is sent again', async () => {
    const s = await opened();
    const get = watch(s.client.get(RO));
    const set = watch(s.client.set(RO, true));
    await flush();

    s.first.lose(1006);
    await flush();
    expect(rejection(get)).toStrictEqual(CONNECTION_LOST);
    expect(rejection(set)).toStrictEqual(CONNECTION_LOST);

    const second = await s.reconnect();
    expect(second.requests()).toEqual([]);
  });

  /** Every request of the client, made now; none may be sent, then or later. */
  async function refused(client: KapsleClient): Promise<void> {
    const outcomes = [
      watch(client.get(RO)),
      watch(client.set(RO, true)),
      watch(client.call('ONB:2.unipi.reboot')),
    ];
    await flush();
    for (const outcome of outcomes) expect(rejection(outcome)).toStrictEqual(CONNECTION_LOST);
  }

  it('[33 §13] a request while connecting rejects at once and is never sent', async () => {
    const s = setup();
    await flush();
    await refused(s.client);
    s.socket().open();
    await flush();
    await refused(s.client);

    s.socket().receive(serverHello());
    await flush();

    expect(s.socket().requests()).toEqual([]);
  });

  it('[33 §13] a request while reconnecting rejects at once and is never sent', async () => {
    const s = await opened();
    s.first.lose(1001);
    await flush();

    await refused(s.client);
    const second = await s.reconnect();

    expect(second.requests()).toEqual([]);
  });

  it('[33 §13] a request while closed rejects at once', async () => {
    const s = await opened();
    s.client.close();
    await flush();

    await refused(s.client);

    expect(s.first.requests()).toEqual([]);
  });
});

describe('[33 §3.1] createClient: subscriptions', () => {
  it('[33 §3.1] subscribe before open sends SUBSCRIBE after the server hello', async () => {
    const s = setup();
    await flush();
    subscriber(s.client, DI);
    s.socket().open();
    await flush();
    subscriber(s.client, RO);
    await flush();
    expect(s.socket().requests()).toEqual([]);

    s.socket().receive(serverHello());
    await flush();

    const id: unknown = expect.any(String);
    expect(s.socket().requests()).toEqual([
      { id, address: DI, method: 'SUBSCRIBE' },
      { id, address: RO, method: 'SUBSCRIBE' },
    ]);
  });

  /** Subscribes to `address`, sends one event of each of `sent` and returns what arrived. */
  async function received(address: string, sent: readonly string[]): Promise<string[]> {
    const s = await opened();
    const { events } = subscriber(s.client, address);
    await flush();
    s.first.ok(s.first.lastRequest(), null);
    for (const [seq, event] of sent.entries()) {
      s.first.receive({ address: event, seq, value: true });
    }
    await flush();
    return events.map((event) => event.address);
  }

  it('[33 §3.1] gives an event to the handler of its address, not of another', async () => {
    const s = await opened();
    const di = subscriber(s.client, DI);
    const ro = subscriber(s.client, RO);
    await flush();

    s.first.receive({ address: DI, seq: 812, value: true });
    await flush();

    expect(di.events).toStrictEqual([{ address: DI, seq: 812, value: true }]);
    expect(ro.events).toEqual([]);
  });

  it('[33 §13] gives an event to the handler of a pattern', async () => {
    await expect(
      received('ONB:2.unipi.*', ['ONB:2.unipi.di.01', 'ONB:2.owire.t.01']),
    ).resolves.toEqual(['ONB:2.unipi.di.01']);
  });

  it('[33 §13] gives an event to the handler of a device tail', async () => {
    await expect(
      received('ONB:2.unipi.di', ['ONB:2.unipi.di.01', 'ONB:2.unipi.ro.04']),
    ).resolves.toEqual(['ONB:2.unipi.di.01']);
  });

  it('[33 §3.1] covers only addresses of the same driver', async () => {
    await expect(received('ONB:2.unipi.di', ['EXT:2.unipi.di.01'])).resolves.toEqual([]);
  });

  it.each(['$links', '$ext.inspector.user'])(
    '[33 §3.1] the api address %s covers only itself',
    async (address) => {
      await expect(received(address, [`${address}.menu`, address])).resolves.toEqual([address]);
    },
  );

  it('[33 §3.1] gives an event to every handler that covers it', async () => {
    const s = await opened();
    const subscribers = [DI, DI, 'ONB:2.unipi.di'].map((a) => subscriber(s.client, a));
    await flush();

    s.first.receive({ address: DI, seq: 1, value: true });
    await flush();

    for (const { events } of subscribers) {
      expect(events).toStrictEqual([{ address: DI, seq: 1, value: true }]);
    }
  });

  it('[33 §13.1] a second subscriber of an address also starts with the current value', async () => {
    const s = await opened();
    subscriber(s.client, DI);
    await flush();
    s.first.ok(s.first.lastRequest(), null);
    s.first.receive({ address: DI, value: false });
    s.first.receive({ address: DI, seq: 7, value: true });
    await flush();
    const before = s.first.requests('SUBSCRIBE').length;

    const late = subscriber(s.client, DI);
    await flush();
    // The client may keep the value itself or ask again; the api then reads it.
    for (const request of s.first.requests('SUBSCRIBE').slice(before)) {
      s.first.ok(request, null);
      s.first.receive({ address: DI, value: true });
    }
    await flush();

    expect(late.events[0]).toMatchObject({ address: DI, value: true });
  });

  it('[33 §3.1] sends UNSUBSCRIBE only when the last handler of an address leaves', async () => {
    const s = await opened();
    const one = subscriber(s.client, DI);
    const two = subscriber(s.client, DI);
    await flush();

    one.off();
    one.off();
    s.first.receive({ address: DI, seq: 1, value: true });
    await flush();
    expect(one.events).toEqual([]);
    expect(two.events).toHaveLength(1);
    expect(s.first.requests('UNSUBSCRIBE')).toEqual([]);

    two.off();
    s.first.receive({ address: DI, seq: 2, value: false });
    await flush();
    expect(two.events).toHaveLength(1);
    const id: unknown = expect.any(String);
    expect(s.first.requests('UNSUBSCRIBE')).toEqual([{ id, address: DI, method: 'UNSUBSCRIBE' }]);
  });

  it('[33 §3.1] subscribes the live subscriptions again after a reconnect', async () => {
    const s = await opened();
    const di = subscriber(s.client, DI);
    const gone = subscriber(s.client, RO);
    await flush();
    gone.off();
    s.first.lose(1001);
    await flush();

    const second = await s.reconnect();
    second.receive({ address: DI, value: true });
    await flush();

    expect(second.requests().map((r) => [r['method'], r['address']])).toEqual([['SUBSCRIBE', DI]]);
    expect(di.events).toStrictEqual([{ address: DI, value: true }]);
  });

  it('[33 §13] a refused SUBSCRIBE reaches its handler as { address, error }', async () => {
    const s = await opened();
    const address = 'ONB:2.unipi.*';
    const refused = subscriber(s.client, address);
    await flush();
    const error = { kind: 'ws', code: 'too-many-subscriptions' };

    s.first.fail(s.first.lastRequest(), error);
    await flush();

    expect(refused.events).toStrictEqual([{ address, error }]);
  });

  it('[33 §13] a refused SUBSCRIBE is sent again after a reconnect', async () => {
    const s = await opened();
    const refused = subscriber(s.client, DI);
    await flush();
    s.first.fail(s.first.lastRequest(), { kind: 'acl', code: 'forbidden' });
    await flush();

    s.first.lose(4403);
    const second = await s.reconnect();

    expect(second.requests('SUBSCRIBE')).toMatchObject([{ address: DI }]);
    second.ok(second.lastRequest(), null);
    second.receive({ address: DI, value: true });
    await flush();
    expect(refused.events.at(-1)).toStrictEqual({ address: DI, value: true });
  });

  it('[33 §3.1] gives the failed read of the api to the handler', async () => {
    const s = await opened();
    const di = subscriber(s.client, DI);
    await flush();
    const event = { address: DI, error: { kind: 'unreachable', detail: 'no answer' } };

    s.first.receive(event);
    await flush();

    expect(di.events).toStrictEqual([event]);
  });

  it('[33 §12] ignores what it does not know', async () => {
    const s = await opened();
    const di = subscriber(s.client, DI);
    await flush();
    const request = watch(s.client.get(RO));
    await flush();
    const get = s.first.lastRequest();

    s.first.receive({ type: 'from-the-future', x: 1 });
    s.first.receive({ re: 'nobody', ok: true, body: 1 });
    s.first.receive({ re: get['id'], ok: true, body: 2, extra: 'field' });
    s.first.receive({ address: DI, seq: 1, value: true, extra: 'field' });
    await flush();

    expect(request.value).toBe(2);
    expect(di.events).toMatchObject([{ address: DI, seq: 1, value: true }]);
    expect(s.client.state).toBe('open');
  });
});

describe('[33 §3.1] createClient: proof', () => {
  const UNLOCK = 'home:device.local.12.unlock';
  const need = { kinds: ['uv', 'pin'], nonce: 'n-3f', exp: 1_793_376_060 };
  const PROOF_NEEDED = { kind: 'auth', code: 'proofNeeded', ...need };
  const proof: WireProof = { nonce: 'n-3f', kind: 'pin', pin: '1234' };

  /** A `proof` whose answers the test gives, one for each call. */
  function asked() {
    const calls: {
      need: ProofNeed;
      resolve: (p: WireProof) => void;
      reject: (e: Error) => void;
    }[] = [];
    const ask = (wanted: ProofNeed): Promise<WireProof> =>
      new Promise((resolve, reject) => {
        calls.push({ need: wanted, resolve, reject });
      });
    return { calls, ask };
  }

  /** An open client with one `call` the api answered with `proofNeeded`. */
  async function needed(cfg: Partial<ClientConfig>) {
    const s = await opened(cfg);
    const request = watch(
      s.client.call(UNLOCK, { code: 1 }, { timeoutMs: 9_000, options: { a: 1 } }),
    );
    await flush();
    s.first.fail(s.first.lastRequest(), PROOF_NEEDED);
    await flush();
    return { ...s, request };
  }

  it('[33 §3.1] asks for the proof and sends the same request again with it', async () => {
    const { calls, ask } = asked();
    const s = await needed({ proof: ask });
    expect(calls.map((c) => c.need)).toStrictEqual([{ address: UNLOCK, method: 'CALL', ...need }]);
    expect(s.request.done).toBe(false);

    calls[0]?.resolve(proof);
    await flush();
    const again = s.first.lastRequest();
    expect(s.first.requests()).toHaveLength(2);
    const id: unknown = expect.any(String);
    expect(again).toStrictEqual({
      id,
      address: UNLOCK,
      method: 'CALL',
      payload: { code: 1 },
      timeoutMs: 9_000,
      options: { a: 1 },
      proof,
    });

    s.first.ok(again, 'open');
    await flush();
    expect(s.request.value).toBe('open');
  });

  it('[33 §3.1] without proof the request rejects with the proofNeeded error', async () => {
    const s = await needed({});

    expect(rejection(s.request)).toMatchObject(PROOF_NEEDED);
    expect(s.first.requests()).toHaveLength(1);
  });

  it('[33 §3.1] when proof rejects, the request rejects with the proofNeeded error', async () => {
    const { calls, ask } = asked();
    const s = await needed({ proof: ask });

    calls[0]?.reject(new Error('cancelled by the user'));
    await flush();

    expect(rejection(s.request)).toMatchObject(PROOF_NEEDED);
    expect(s.first.requests()).toHaveLength(1);
  });

  it('[33 §13] a second proofNeeded rejects; proof was called once', async () => {
    const { calls, ask } = asked();
    const s = await needed({ proof: ask });
    calls[0]?.resolve(proof);
    await flush();

    s.first.fail(s.first.lastRequest(), { ...PROOF_NEEDED, nonce: 'n-4a' });
    await flush();

    expect(rejection(s.request)).toMatchObject({ kind: 'auth', code: 'proofNeeded' });
    expect(calls).toHaveLength(1);
    expect(s.first.requests()).toHaveLength(2);
  });

  it('[33 §3.1] calls proof once for each request', async () => {
    const { calls, ask } = asked();
    const s = await needed({ proof: ask });
    void s.client.set(UNLOCK, true).catch(() => undefined);
    await flush();

    s.first.fail(s.first.lastRequest(), { ...PROOF_NEEDED, nonce: 'n-4a' });
    await flush();

    expect(calls.map((c) => [c.need.method, c.need.nonce])).toEqual([
      ['CALL', 'n-3f'],
      ['SET', 'n-4a'],
    ]);
  });

  it('[33 §3.1] never sends a request whose connection was lost while proof ran', async () => {
    const { calls, ask } = asked();
    const s = await needed({ proof: ask });
    s.first.lose(1001);
    const second = await s.reconnect();

    calls[0]?.resolve(proof);
    await flush();

    expect(rejection(s.request)).toStrictEqual(CONNECTION_LOST);
    expect(s.first.requests()).toHaveLength(1);
    expect(second.requests()).toEqual([]);
  });
});
