import type { LineTransport } from '@kapsle/line-kit';
import {
  millis,
  remaining,
  type CallOutcome,
  type Clock,
  type Logger,
  type Millis,
} from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliBusHealth } from './dali-bus-health.js';
import type { DaliController } from './dali-controller.js';
import type { DaliSendOptions } from './dali-send-options.js';
import { encodeMessage, FoxtronReader, type FoxtronMessage } from './foxtron-message.js';
import type { DaliBusTransaction, DaliFrame } from './frame-model.js';
import { isSentTwice } from './is-sent-twice.js';

type Outcome = CallOutcome<DaliBusTransaction, DaliBusExceptionKind>;
type BusMessage = Extract<FoxtronMessage, { kind: 'bus' }>;

/** How long a confirmation and the power status are waited for (18 §6.1, §6.2). */
const REPLY_MS = millis(500);
/** How often the line is looked at (18 §6.2). */
const LINE_POLL_MS = millis(5_000);
/** Message `6`, item 3: the power status (18 §6.2). */
const QUERY_POWER = [0x06, 0x03];
/** Message `10`: the end of a sequence (18 §6). */
const END_SEQUENCE = [0x0a, 0x00];

/** The health of each code of message `5`; message `7` uses the first four (18 §6.2). */
const CODE_HEALTH: readonly Pick<DaliBusHealth, 'state' | 'detail'>[] = [
  { state: 'online' },
  { state: 'offline', detail: 'short-circuit' },
  { state: 'offline', detail: 'mains-voltage' },
  { state: 'offline', detail: 'unsuitable-power-supply' },
  { state: 'degraded', detail: 'buffer-full' },
  { state: 'degraded', detail: 'checksum-error' },
  { state: 'degraded', detail: 'invalid-command' },
];

/** The frame of the `send` that waits, and how to end it. */
interface Waiting {
  readonly frame: DaliFrame;
  readonly end: (outcome: Outcome) => void;
}

function sameBytes(a: DaliFrame, b: DaliFrame): boolean {
  return a.addressByte === b.addressByte && a.dataByte === b.dataByte;
}

function refused(domainErrorKind: DaliBusExceptionKind, detail: string): Outcome {
  return { ok: false, kind: 'domain-error', domainErrorKind, detail };
}

/** The one bus of a Foxtron converter, spoken to in its ASCII protocol (18 §6). */
export class FoxtronController implements DaliController {
  readonly #line: LineTransport;
  readonly #clock: Clock;
  readonly #log: Logger;
  readonly #reader = new FoxtronReader();
  readonly #closed = new AbortController();
  #health: DaliBusHealth = { state: 'unknown', lastGoodAt: null };
  #waiting: Waiting | undefined;
  /** A `2x` frame confirmed once: a second confirmation of it is dropped (18 §6.1). */
  #confirmed: DaliFrame | undefined;
  /** A `more` frame went out and no later frame has completed the sequence. */
  #sequenceOpen = false;
  /** The `lastOpenAt` of the line the power status was last asked on. */
  #askedOn: Millis | null = null;
  /** Ends the wait for the power status. */
  #powerWait: AbortController | undefined;
  readonly #trafficListeners: ((t: DaliBusTransaction) => void)[] = [];
  readonly #healthListeners: ((h: DaliBusHealth) => void)[] = [];

  constructor(line: LineTransport, deps: { readonly clock: Clock; readonly log: Logger }) {
    this.#line = line;
    this.#clock = deps.clock;
    this.#log = deps.log;
  }

  /** The line is its owner's to open and close (13 §3). */
  open(): Promise<void> {
    this.#line.onData((bytes) => {
      if (this.#closed.signal.aborted) return;
      for (const message of this.#reader.read(bytes)) this.#receive(message);
    });
    this.#lookAtLine();
    void this.#pollLine();
    return Promise.resolve();
  }

  /** A `send` that waits ends as `unreachable`. */
  close(): Promise<void> {
    this.#closed.abort();
    this.#powerWait?.abort();
    this.#waiting?.end({ ok: false, kind: 'unreachable', detail: 'the controller is closed' });
    this.#endSequence();
    return Promise.resolve();
  }

  /** One frame at a time: the controller declares no `queue`. */
  send(frame: DaliFrame, opts?: DaliSendOptions): Promise<Outcome> {
    if (this.#waiting !== undefined) {
      return Promise.reject(new Error('a send is already waiting for its confirmation'));
    }
    if (this.#closed.signal.aborted || this.#line.health().state !== 'open') {
      this.#lookAtLine();
      this.#endSequence();
      return Promise.resolve({ ok: false, kind: 'unreachable', detail: 'the line is not open' });
    }
    if (this.#confirmed !== undefined && sameBytes(this.#confirmed, frame)) {
      this.#confirmed = undefined;
    }
    const budget =
      opts?.deadline === undefined
        ? REPLY_MS
        : millis(Math.min(REPLY_MS, remaining(this.#clock, opts.deadline)));
    return new Promise((resolve) => {
      const over = new AbortController();
      const waiting: Waiting = {
        frame,
        end: (outcome) => {
          if (this.#waiting !== waiting) return;
          this.#waiting = undefined;
          over.abort();
          // before the caller goes on, so that nothing is written in between
          if (!outcome.ok) this.#endSequence();
          else if (opts?.more !== true) this.#sequenceOpen = false;
          resolve(outcome);
        },
      };
      this.#waiting = waiting;
      this.#after(budget, over.signal, () => {
        this.#setHealth({ state: 'degraded' });
        waiting.end({ ok: false, kind: 'timeout', detail: 'no confirmation from the converter' });
      });
      const parameter = (opts?.more === true ? 0b10 : 0) | (frame.sendTwice ? 0b01 : 0);
      // Message `11`, priority 0 (the converter picks it), 16 bits (protocol v1.7 §4.2).
      const data = [0x0b, 0x00, 0x10, frame.addressByte, frame.dataByte, parameter];
      if (opts?.more === true) this.#sequenceOpen = true;
      this.#write(data, () => {
        waiting.end({
          ok: false,
          kind: 'unreachable',
          detail: 'the line did not take the message',
        });
      });
    });
  }

  onTraffic(cb: (t: DaliBusTransaction) => void): void {
    this.#trafficListeners.push(cb);
  }

  health(): DaliBusHealth {
    return { ...this.#health };
  }

  onHealth(cb: (h: DaliBusHealth) => void): void {
    this.#healthListeners.push(cb);
  }

  #write(data: readonly number[], failed?: () => void): void {
    this.#line.write(encodeMessage(data)).catch((error: unknown) => {
      this.#log.debug('the line did not take a message', { detail: String(error) });
      failed?.();
    });
  }

  /** A sequence cut short is closed, so other masters get the bus back (18 §6). */
  #endSequence(): void {
    if (!this.#sequenceOpen) return;
    this.#sequenceOpen = false;
    this.#write(END_SEQUENCE);
  }

  /** Runs `then` after `ms`, unless `signal` aborts first. */
  #after(ms: Millis, signal: AbortSignal, then: () => void): void {
    void this.#clock.sleep(ms, signal).then(then, (reason: unknown) => {
      if (!signal.aborted) this.#log.error('a timer of the controller failed', reason);
    });
  }

  async #pollLine(): Promise<void> {
    const { signal } = this.#closed;
    for (;;) {
      try {
        await this.#clock.sleep(LINE_POLL_MS, signal);
      } catch (error) {
        // `close()` rejects the sleep; anything else is a bug.
        if (!signal.aborted) this.#log.error('the line is no longer looked at', error);
        return;
      }
      this.#lookAtLine();
    }
  }

  /** Asks for the power status each time the line has opened (18 §6.2). */
  #lookAtLine(): void {
    if (this.#closed.signal.aborted) return;
    const { state, lastOpenAt } = this.#line.health();
    if (state !== 'open') {
      this.#setHealth({ state: 'offline' });
    } else if (lastOpenAt !== this.#askedOn) {
      this.#askedOn = lastOpenAt;
      this.#askPower();
    }
  }

  #askPower(): void {
    this.#powerWait?.abort();
    const wait = new AbortController();
    this.#powerWait = wait;
    this.#after(REPLY_MS, wait.signal, () => {
      this.#setHealth({ state: 'degraded' });
    });
    this.#write(QUERY_POWER);
  }

  #receive(message: FoxtronMessage): void {
    switch (message.kind) {
      case 'bus':
        this.#setHealth({ state: 'online' });
        this.#receiveFrame(message);
        return;
      case 'unreadable':
        if (message.own) {
          this.#waiting?.end(
            refused('bus-collision-unresolved', 'the frame was unreadable on the bus'),
          );
        }
        return;
      case 'event':
        this.#setCode(message.code);
        if (message.code === 4) {
          this.#waiting?.end(refused('buffer-full', 'the buffer of the converter is full'));
        } else if (message.code !== 0) {
          this.#waiting?.end(
            refused('controller-error', `the converter reported code ${String(message.code)}`),
          );
        }
        return;
      case 'power':
        this.#powerWait?.abort();
        this.#setCode(message.code);
        return;
    }
  }

  #receiveFrame({ own, dali, backward }: BusMessage): void {
    const [addressByte, dataByte] = dali;
    // Only a 16-bit frame is a `DaliFrame` (18 §5).
    if (dali.length !== 2 || addressByte === undefined || dataByte === undefined) return;
    const frame = { addressByte, dataByte, sendTwice: isSentTwice(addressByte, dataByte) };
    const waiting =
      own && this.#waiting !== undefined && sameBytes(this.#waiting.frame, frame)
        ? this.#waiting
        : undefined;
    if (own && waiting === undefined && this.#confirmed !== undefined) {
      if (sameBytes(this.#confirmed, frame)) {
        this.#confirmed = undefined;
        return;
      }
    }
    const transaction: DaliBusTransaction = {
      forward: waiting?.frame ?? frame,
      ...(backward && { backward }),
      origin: own ? 'self' : 'other',
      observedAt: new Date(this.#clock.now()),
    };
    if (waiting?.frame.sendTwice === true) this.#confirmed = waiting.frame;
    // first, so that a listener finds no `send` waiting; the caller goes on after the listeners
    waiting?.end({ ok: true, result: transaction });
    for (const listener of this.#trafficListeners) listener(transaction);
  }

  #setCode(code: number): void {
    const health = CODE_HEALTH[code];
    if (health !== undefined) this.#setHealth(health);
  }

  /** A state stays until another one applies, but `degraded` never replaces `offline`. */
  #setHealth({ state, detail }: Pick<DaliBusHealth, 'state' | 'detail'>): void {
    const before = this.#health;
    if (state === 'degraded' && before.state === 'offline') return;
    const lastGoodAt = state === 'online' ? new Date(this.#clock.now()) : before.lastGoodAt;
    this.#health = { state, ...(detail !== undefined && { detail }), lastGoodAt };
    if (state === before.state && detail === before.detail) return;
    for (const listener of this.#healthListeners) listener(this.health());
  }
}
