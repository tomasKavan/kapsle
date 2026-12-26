import { randomUUID } from 'node:crypto';

import type {
  ClientHello,
  Control,
  Limits,
  ServerHello,
  WireRequest,
  WireResponse,
} from '@kapsle/client';
import { millis } from '@kapsle/module-sdk';

import type { ApiAddresses } from './api-addresses.js';
import type { Uploads } from './create-uploads.js';
import type { HostedExtension } from './hosted-extension.js';
import { Outbox } from './outbox.js';
import { parseClientMessage } from './parse-client-message.js';
import { PendingReceives } from './pending-receives.js';
import type { Gate } from './gate.js';
import type { RequestsInFlight } from './requests-in-flight.js';
import { relayRequest } from './relay-request.js';
import { Subscriber } from './subscriber.js';
import type { SubscriptionHub } from './subscription-hub.js';
import type { SessionHostOptions } from './session-host-options.js';
import type { Session } from './session.js';
import type { Upgrade } from './upgrade.js';
import type { WireConnection } from './wire-connection.js';
import type { WsExtension } from './ws-extension.js';
import { WsRefusalError } from './ws-refusal-error.js';

/** 33 §11 */
const HELLO_TIMEOUT_MS = millis(10_000);

/** What all connections of one session host share. */
interface Shared {
  readonly options: SessionHostOptions;
  readonly limits: Limits;
  readonly gate: Gate;
  readonly hub: SubscriptionHub;
  readonly addresses: ApiAddresses;
  readonly uploads: Uploads | undefined;
  /** The extension that owns each control type. */
  readonly owners: ReadonlyMap<string, WsExtension>;
  readonly requests: RequestsInFlight;
  /** Told once, when the connection ends. */
  readonly ended: (connection: Connection) => void;
}

type State =
  | { readonly phase: 'awaiting-hello' }
  | { readonly phase: 'connecting' | 'open'; readonly session: Session }
  | { readonly phase: 'ended' };

/** One connection of the session protocol, from the client hello to its end (33 §2). */
export class Connection {
  private state: State = { phase: 'awaiting-hello' };
  private readonly helloTimer = new AbortController();
  private readonly receives: PendingReceives;
  private readonly outbox: Outbox;
  /** Made with the session. */
  private subscriber: Subscriber | undefined;
  /** How many extensions of the list were reached; each gets `onClose` (33 §7). */
  private reached = 0;
  /** The extension whose `onConnection` runs. */
  private running: HostedExtension | undefined;
  private readonly gone = new Error('the connection ended');
  /** The client's ids of the requests in flight (33 §3). */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly conn: WireConnection,
    private readonly upgrade: Upgrade,
    private readonly shared: Shared,
  ) {
    this.receives = new PendingReceives(shared.options.clock);
    const { clock, highWaterBytes, stallMs } = shared.options;
    this.outbox = new Outbox(conn, {
      clock,
      highWaterBytes,
      stallMs,
      stalled: () => {
        this.close(4429);
      },
    });
    conn.onFrame((frame) => {
      this.onFrame(frame);
    });
    conn.onClose(() => {
      this.end();
    });
    shared.options.clock.sleep(HELLO_TIMEOUT_MS, this.helloTimer.signal).then(
      () => {
        this.close(4408);
      },
      // aborted: the hello came, or the connection ended
      () => undefined,
    );
  }

  close(code: number, reason?: string): void {
    if (this.isEnded()) return;
    // the socket first: `end` runs extensions, and nothing may be sent after the close
    this.conn.close(code, reason);
    this.end();
  }

  /** Closes a connection that has had no server hello (33 §2.1). */
  closeUnlessOpen(code: number): void {
    if (this.state.phase !== 'open') this.close(code);
  }

  private isEnded(): boolean {
    return this.state.phase === 'ended';
  }

  private end(): void {
    const { state } = this;
    if (state.phase === 'ended') return;
    this.state = { phase: 'ended' };
    this.helloTimer.abort();
    this.outbox.stop();
    if (this.subscriber !== undefined) {
      this.shared.hub.remove(this.subscriber);
      this.subscriber.uploads?.end();
    }
    this.receives.rejectAll(this.gone);
    this.shared.ended(this);
    if (state.phase === 'awaiting-hello') return;
    for (const hosted of this.shared.options.extensions.slice(0, this.reached)) {
      // the running one is told by `open`, once it settles
      if (hosted !== this.running) this.notifyClose(hosted, state.session);
    }
  }

  private notifyClose({ id, extension }: HostedExtension, session: Session): void {
    try {
      extension.onClose?.(session);
    } catch (error) {
      this.shared.options.log.error('onClose failed', error, { extension: id });
    }
  }

  private write(msg: object): void {
    if (!this.isEnded()) this.outbox.write(msg);
  }

  private onFrame(frame: string): void {
    if (this.isEnded()) return;
    if (Buffer.byteLength(frame) > this.shared.limits.maxMessageBytes) {
      this.close(1009);
      return;
    }
    const message = parseClientMessage(frame);
    if (message.kind === 'invalid') {
      this.close(4400);
      return;
    }
    switch (this.state.phase) {
      case 'awaiting-hello':
        if (message.kind === 'control') this.onHello(message.msg);
        else this.close(4400);
        return;
      case 'connecting':
        if (message.kind !== 'control' || !this.receives.take(message.msg)) this.close(4400);
        return;
      case 'open':
        if (message.kind === 'control') void this.deliver(this.state.session, message.msg);
        else this.onRequest(message.request);
        return;
      case 'ended':
        return;
    }
  }

  private onHello(msg: Control): void {
    const { type, v, client, ...keys } = msg;
    if (type !== 'hello' || (client !== undefined && typeof client !== 'string')) {
      this.close(4400);
      return;
    }
    if (v !== 1) {
      this.write({ type: 'unsupported', v: [1] });
      this.close(4426);
      return;
    }
    this.helloTimer.abort();
    const session = this.createSession({
      ...keys,
      type,
      v,
      ...(client === undefined ? {} : { client }),
    });
    const { extensions, log } = this.shared.options;
    this.subscriber = new Subscriber(
      session,
      this.outbox,
      extensions,
      log,
      this.shared.uploads?.session(),
    );
    this.state = { phase: 'connecting', session };
    void this.open(session);
  }

  private createSession(hello: ClientHello): Session {
    return {
      id: randomUUID(),
      hello,
      upgrade: this.upgrade,
      state: {},
      send: (msg) => {
        this.write(msg);
      },
      receive: (type, timeoutMs) => {
        if (this.isEnded()) return Promise.reject(this.gone);
        return this.running
          ? this.receives.add(type, timeoutMs)
          : Promise.reject(new Error('receive works only inside onConnection'));
      },
      close: (code, reason) => {
        this.close(code, reason);
      },
    };
  }

  /** Runs `onConnection` in list order, then sends the server hello. */
  private async open(session: Session): Promise<void> {
    for (const hosted of this.shared.options.extensions) {
      if (this.isEnded()) return;
      this.reached += 1;
      this.running = hosted;
      try {
        await hosted.extension.onConnection?.(session);
      } catch (error) {
        this.refuse(hosted.id, error);
        return;
      } finally {
        this.running = undefined;
        this.receives.rejectAll(new Error('onConnection is over'));
        // also after `refuse`, which ends the connection
        if (this.isEnded()) this.notifyClose(hosted, session);
      }
    }
    if (this.isEnded()) return;
    this.state = { phase: 'open', session };
    const { apiId, kapsleVersion } = this.shared.options;
    const hello: ServerHello = {
      type: 'hello',
      v: 1,
      apiId,
      kapsleVersion,
      session: session.id,
      limits: this.shared.limits,
    };
    this.write(hello);
  }

  /** Closes after an `onConnection` that threw (33 §7). */
  private refuse(extension: string, error: unknown): void {
    // a `receive` cut off by the end of the connection is no fault of the extension
    if (error === this.gone) return;
    if (error instanceof WsRefusalError) {
      this.close(error.code, error.reason);
      return;
    }
    this.shared.options.log.error('onConnection failed', error, { extension });
    this.close(1011);
  }

  private onRequest(sent: WireRequest): void {
    const { requests } = this.shared;
    // no hook runs and no driver sees it (33 §2.1)
    if (requests.draining) {
      const error = { kind: 'not-ready', detail: 'the api is draining' } as const;
      this.write({ re: sent.id, ok: false, error } satisfies WireResponse);
    } else void requests.track(this.request(sent));
  }

  private async request(sent: WireRequest): Promise<void> {
    const { subscriber } = this;
    if (subscriber === undefined) return;
    const { id } = sent;
    if (this.inFlight.has(id)) {
      const error = { kind: 'ws', code: 'duplicate-id' };
      this.write({ re: id, ok: false, error } satisfies WireResponse);
      return;
    }
    this.inFlight.add(id);
    const { options, gate, hub, addresses, limits } = this.shared;
    const relay = { ...options, gate, hub, addresses, limits };
    const { res, subscription } = await relayRequest(relay, subscriber, sent);
    this.inFlight.delete(id);
    try {
      this.write(res);
      subscription?.activate();
    } catch (error) {
      // a hook can leave a response that is no JSON
      subscription?.cancel();
      options.log.error('no response sent', error, { address: sent.address });
    }
  }

  private async deliver(session: Session, msg: Control): Promise<void> {
    try {
      await this.shared.owners.get(msg.type)?.onMessage?.(session, msg);
    } catch (error) {
      this.shared.options.log.error('onMessage failed', error, { type: msg.type });
    }
  }
}
