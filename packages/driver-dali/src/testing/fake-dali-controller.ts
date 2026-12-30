import type { CallOutcome } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from '../dali-bus-exception-kind.js';
import type { DaliBusHealth } from '../dali-bus-health.js';
import type { DaliController } from '../dali-controller.js';
import type { DaliSendOptions } from '../dali-send-options.js';
import type { DaliBusTransaction, DaliFrame } from '../frame-model.js';

function matches(
  match: Partial<DaliFrame> | ((f: DaliFrame) => boolean),
  frame: DaliFrame,
): boolean {
  if (typeof match === 'function') return match(frame);
  return (
    (match.addressByte === undefined || match.addressByte === frame.addressByte) &&
    (match.dataByte === undefined || match.dataByte === frame.dataByte) &&
    (match.sendTwice === undefined || match.sendTwice === frame.sendTwice)
  );
}

/** A scripted bus: the test says what it answers (18 §12.1). */
export class FakeDaliController implements DaliController {
  declare readonly queue?: { readonly depth: number; readonly priorities?: boolean };
  #state: 'new' | 'open' | 'closed' = 'new';
  #health: DaliBusHealth = { state: 'unknown', lastGoodAt: null };
  readonly #sent: ({ frame: DaliFrame } & DaliSendOptions)[] = [];
  readonly #replies: {
    match: Partial<DaliFrame> | ((f: DaliFrame) => boolean);
    outcome: CallOutcome<DaliBusTransaction, DaliBusExceptionKind>;
  }[] = [];
  readonly #holds = new Set<{
    match: Partial<DaliFrame> | ((f: DaliFrame) => boolean);
    released: Promise<void>;
  }>();
  readonly #trafficListeners: ((t: DaliBusTransaction) => void)[] = [];
  readonly #healthListeners: ((h: DaliBusHealth) => void)[] = [];

  constructor(opts?: { queue?: { depth: number; priorities?: boolean } }) {
    if (opts?.queue !== undefined) this.queue = opts.queue;
  }

  /** Every frame with its options, in order. */
  get sent(): readonly ({ frame: DaliFrame } & DaliSendOptions)[] {
    return this.#sent;
  }

  get state(): 'new' | 'open' | 'closed' {
    return this.#state;
  }

  open(): Promise<void> {
    this.#state = 'open';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.#state = 'closed';
    return Promise.resolve();
  }

  /** Rejects on a frame no `reply` matches. */
  async send(
    frame: DaliFrame,
    opts?: DaliSendOptions,
  ): Promise<CallOutcome<DaliBusTransaction, DaliBusExceptionKind>> {
    this.#sent.push({ ...opts, frame });
    const held = [...this.#holds].filter((hold) => matches(hold.match, frame));
    await Promise.all(held.map((hold) => hold.released));
    const reply = this.#replies.find((r) => matches(r.match, frame));
    if (reply === undefined) {
      throw new Error(`no reply for frame ${String(frame.addressByte)} ${String(frame.dataByte)}`);
    }
    return reply.outcome;
  }

  /** The first match wins. */
  reply(
    match: Partial<DaliFrame> | ((f: DaliFrame) => boolean),
    outcome: CallOutcome<DaliBusTransaction, DaliBusExceptionKind>,
  ): void {
    this.#replies.push({ match, outcome });
  }

  /** `send` of a matching frame stays pending until the returned function runs. */
  hold(match: Partial<DaliFrame> | ((f: DaliFrame) => boolean)): () => void {
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hold = { match, released };
    this.#holds.add(hold);
    return () => {
      this.#holds.delete(hold);
      release();
    };
  }

  onTraffic(cb: (t: DaliBusTransaction) => void): void {
    this.#trafficListeners.push(cb);
  }

  /** A transaction on the bus that is not ours. */
  traffic(t: DaliBusTransaction): void {
    for (const listener of this.#trafficListeners) listener(t);
  }

  health(): DaliBusHealth;
  /** Sets `health()` and calls `onHealth`. */
  health(h: DaliBusHealth): void;
  health(h?: DaliBusHealth): DaliBusHealth | undefined {
    if (h === undefined) return this.#health;
    this.#health = h;
    for (const listener of this.#healthListeners) listener(h);
    return undefined;
  }

  onHealth(cb: (h: DaliBusHealth) => void): void {
    this.#healthListeners.push(cb);
  }
}
