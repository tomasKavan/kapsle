import type { LineTransport } from '@kapsle/line-kit';
import {
  millis,
  remaining,
  type CallOutcome,
  type Clock,
  type InstanceContext,
} from '@kapsle/module-sdk';
import modbusSerial from 'modbus-serial';

import { Breaker, type Turn } from './breaker.js';
import { checkLimits, type ModbusRequest } from './check-limits.js';
import { LineLock, unlessAborted } from './line-lock.js';
import { LinePort } from './line-port.js';
import type { ModbusExceptionKind } from './modbus-exception-kind.js';
import { exceptionOutcome, isAnswer } from './modbus-exception.js';
import type { ModbusHealth } from './modbus-health.js';
import type { ModbusRequestBase } from './modbus-request-base.js';
import type { ModbusTransportConfig } from './modbus-transport-config.js';
import type { ModbusTransport } from './modbus-transport.js';
import { readBytes } from './read-bytes.js';
import { t35Ms } from './t35-ms.js';
import { wireMs } from './wire-ms.js';

/** The kinds that own their wire. */
export type WireConfig = Extract<ModbusTransportConfig, { kind: 'modbus-tcp' | 'modbus-rtu' }>;

type Outcome<R> = CallOutcome<R, ModbusExceptionKind>;

/** How `modbus-serial` ends a request. */
type Done<T> = (error: Error | null, value: T) => void;

/** One request and its reply on the wire; `send` makes the library write it. */
type Exchange = <T>(send: (done: Done<T>) => void) => Promise<Outcome<T>>;

// 11 §4, Defaults: RTU 5 × the nominal time + 50 ms, TCP 500 ms.
const RTU_TIMEOUT_FACTOR = 5;
const RTU_TIMEOUT_MARGIN_MS = 50;
const TCP_TIMEOUT_MS = 500;
const TIMEOUT = { ok: false, kind: 'timeout', detail: 'no reply in time' } as const;

function unreachable(detail: string) {
  return { ok: false, kind: 'unreachable', detail } as const;
}

/** `bytes`: of the request and its normal reply, as RTU frames. */
function timeoutMs(config: WireConfig, bytes: number): number {
  if (config.timeoutMs !== undefined) return config.timeoutMs;
  if (config.kind === 'modbus-tcp') return TCP_TIMEOUT_MS;
  return RTU_TIMEOUT_FACTOR * wireMs(config, bytes) + RTU_TIMEOUT_MARGIN_MS;
}

/** The engine of `modbus-tcp` and `modbus-rtu` (11 §2–§5). */
export class WireTransport implements ModbusTransport {
  readonly #config: WireConfig;
  readonly #clock: Clock;
  readonly #line: LineTransport;
  readonly #port: LinePort;
  readonly #client: InstanceType<typeof modbusSerial.default>;
  readonly #breaker: Breaker;
  readonly #lock = new LineLock();
  /** On the clock: when the last frame ended. */
  #quietSince: number | undefined;

  constructor(config: WireConfig, ctx: InstanceContext, line: LineTransport) {
    // A copy: a later change by the caller must not reach the requests.
    this.#config = { ...config };
    this.#clock = ctx.clock;
    this.#line = line;
    this.#breaker = new Breaker({
      clock: ctx.clock,
      calendar: ctx.calendar,
      maxFailures: config.maxFailures,
      probeMs: config.probeMs,
    });
    this.#port = new LinePort(config.kind === 'modbus-rtu' ? 'rtu' : 'tcp', line, () => {
      this.#quietSince = this.#clock.now();
    });
    this.#client = new modbusSerial.default(this.#port);
    // Registers the library's reply handler; the line is not touched.
    this.#client.open();
  }

  open(): Promise<void> {
    return this.#line.open();
  }

  close(): Promise<void> {
    return this.#line.close();
  }

  async readCoils(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<Outcome<boolean[]>> {
    const { unitId, address, count, deadline } = req;
    const call = { method: 'readCoils', unitId, address, count } as const;
    return this.#request(call, deadline, readBytes('coil', count), async (exchange) =>
      bits(
        await exchange<{ data: boolean[] }>((done) => {
          this.#client.writeFC1(unitId, address, count, done);
        }),
        count,
      ),
    );
  }

  async readDiscreteInputs(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<Outcome<boolean[]>> {
    const { unitId, address, count, deadline } = req;
    const call = { method: 'readDiscreteInputs', unitId, address, count } as const;
    return this.#request(call, deadline, readBytes('discreteInput', count), async (exchange) =>
      bits(
        await exchange<{ data: boolean[] }>((done) => {
          this.#client.writeFC2(unitId, address, count, done);
        }),
        count,
      ),
    );
  }

  async readHoldingRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<Outcome<number[]>> {
    const { unitId, address, count, deadline } = req;
    const call = { method: 'readHoldingRegisters', unitId, address, count } as const;
    return this.#request(call, deadline, readBytes('holdingReg', count), (exchange) =>
      this.#readHolding(exchange, unitId, address, count),
    );
  }

  async readInputRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<Outcome<number[]>> {
    const { unitId, address, count, deadline } = req;
    const call = { method: 'readInputRegisters', unitId, address, count } as const;
    return this.#request(call, deadline, readBytes('inputReg', count), async (exchange) =>
      map(
        await exchange<{ data: number[] }>((done) => {
          this.#client.writeFC4(unitId, address, count, done);
        }),
        (reply) => reply.data,
      ),
    );
  }

  async writeSingleCoil(
    req: ModbusRequestBase & { readonly value: boolean },
  ): Promise<Outcome<boolean>> {
    const { unitId, address, value, deadline } = req;
    const call = { method: 'writeSingleCoil', unitId, address, value } as const;
    return this.#request(call, deadline, 16, async (exchange) =>
      map(
        await exchange<{ state: boolean }>((done) => {
          this.#client.writeFC5(unitId, address, value, done);
        }),
        (reply) => reply.state,
      ),
    );
  }

  async writeSingleRegister(
    req: ModbusRequestBase & { readonly value: number },
  ): Promise<Outcome<number>> {
    const { unitId, address, value, deadline } = req;
    const call = { method: 'writeSingleRegister', unitId, address, value } as const;
    return this.#request(call, deadline, 16, (exchange) =>
      this.#writeRegister(exchange, unitId, address, value),
    );
  }

  async writeMultipleCoils(
    req: ModbusRequestBase & { readonly values: boolean[] },
  ): Promise<Outcome<void>> {
    const { unitId, address, deadline } = req;
    // A copy: the caller may change its array while the request waits for the line.
    const values = [...req.values];
    const call = { method: 'writeMultipleCoils', unitId, address, values } as const;
    return this.#request(call, deadline, 17 + Math.ceil(values.length / 8), async (exchange) =>
      map(
        await exchange<unknown>((done) => {
          this.#client.writeFC15(unitId, address, values, done);
        }),
        () => undefined,
      ),
    );
  }

  async writeMultipleRegisters(
    req: ModbusRequestBase & { readonly values: number[] },
  ): Promise<Outcome<void>> {
    const { unitId, address, deadline } = req;
    const values = [...req.values];
    const call = { method: 'writeMultipleRegisters', unitId, address, values } as const;
    return this.#request(call, deadline, 17 + 2 * values.length, async (exchange) =>
      map(
        await exchange<unknown>((done) => {
          this.#client.writeFC16(unitId, address, values, done);
        }),
        () => undefined,
      ),
    );
  }

  async updateRegister(
    req: ModbusRequestBase & { readonly mask: number; readonly value: number },
  ): Promise<Outcome<number>> {
    const { unitId, address, mask, value, deadline } = req;
    const call = { method: 'updateRegister', unitId, address, mask, value } as const;
    // FC 3 of one register, then FC 6 (16 bytes).
    const bytes = readBytes('holdingReg', 1) + 16;
    return this.#request(call, deadline, bytes, async (exchange) => {
      const read = await this.#readHolding(exchange, unitId, address, 1);
      if (!read.ok) return read;
      // The gate lets only a reply with the one register through.
      const [current = 0] = read.result;
      const next = (current & ~mask) | (value & mask);
      return this.#writeRegister(exchange, unitId, address, next);
    });
  }

  health(unitId?: number): ModbusHealth {
    return this.#breaker.health(unitId);
  }

  async #readHolding(
    exchange: Exchange,
    unitId: number,
    address: number,
    count: number,
  ): Promise<Outcome<number[]>> {
    const outcome = await exchange<{ data: number[] }>((done) => {
      this.#client.writeFC3(unitId, address, count, done);
    });
    return map(outcome, (reply) => reply.data);
  }

  async #writeRegister(
    exchange: Exchange,
    unitId: number,
    address: number,
    value: number,
  ): Promise<Outcome<number>> {
    const outcome = await exchange<{ value: number }>((done) => {
      this.#client.writeFC6(unitId, address, value, done);
    });
    return map(outcome, (reply) => reply.value);
  }

  /**
   * One hold of the line: limits, deadline, mutex, breaker and health of 11 §4.
   *
   * @param bytes of the requests and their normal replies, for the RTU timeout
   */
  async #request<R>(
    call: ModbusRequest,
    deadline: ModbusRequestBase['deadline'],
    bytes: number,
    run: (exchange: Exchange) => Promise<Outcome<R>>,
  ): Promise<Outcome<R>> {
    checkLimits(call);
    const left = deadline === undefined ? undefined : remaining(this.#clock, deadline);
    if (left === 0) return TIMEOUT;

    // Aborted when the time of the request is up; `over` ends the timers that would do it.
    const expired = new AbortController();
    const over = new AbortController();
    const expireAfter = (ms: number): void => {
      this.#clock.sleep(millis(ms), over.signal).then(
        () => {
          expired.abort();
        },
        // Rejects only when `over` is aborted.
        () => undefined,
      );
    };
    if (left !== undefined) expireAfter(left);

    let release: (() => void) | undefined;
    try {
      release = await this.#lock.acquire(expired.signal);
      if (release === undefined) return TIMEOUT;
      if (this.#breaker.refuses(call.unitId)) return unreachable('the unit is offline');

      let turn: Turn | undefined;
      let timed = false;
      // A call, so the compiler does not take the answer from before an `await`.
      const isExpired = (): boolean => expired.signal.aborted;
      const outcome = await run(async <T>(send: (done: Done<T>) => void) => {
        await this.#pause(expired.signal);
        if (isExpired()) return TIMEOUT;
        const open = await this.#flush(expired.signal);
        if (isExpired()) return TIMEOUT;
        // From here the request has its turn on the line, and counts for the health.
        turn ??= this.#breaker.admit(call.unitId);
        if (!open) return unreachable('the line is not open');
        // The timeout starts when the first request goes on the wire.
        if (!timed) expireAfter(timeoutMs(this.#config, bytes));
        timed = true;
        return this.#transact(send, expired.signal);
      });
      turn?.(isAnswer(outcome));
      return outcome;
    } finally {
      release?.();
      over.abort();
    }
  }

  /** Waits for the t3.5 silence after the last frame. */
  async #pause(expired: AbortSignal): Promise<void> {
    // TCP frames need no silence between them.
    if (this.#config.kind === 'modbus-tcp' || this.#quietSince === undefined) return;
    const wait = this.#quietSince + t35Ms(this.#config) - this.#clock.now();
    if (wait <= 0) return;
    await this.#clock.sleep(millis(wait), expired).catch((reason: unknown) => {
      if (!expired.aborted) throw reason;
    });
  }

  /** The RX flush of 11 §2, RTU only; `false` when the line is not open. */
  async #flush(expired: AbortSignal): Promise<boolean> {
    if (this.#config.kind === 'modbus-tcp') return true;
    const flushed = this.#line.flush().then(
      () => true,
      () => false,
    );
    return (await unlessAborted(flushed, expired)) ?? true;
  }

  async #transact<T>(send: (done: Done<T>) => void, expired: AbortSignal): Promise<Outcome<T>> {
    const ended = new Promise<Outcome<T>>((resolve, reject) => {
      this.#port.begin(() => {
        resolve(unreachable('the line did not take the request'));
      });
      send((error, value) => {
        if (error === null) resolve({ ok: true, result: value });
        else if ('modbusCode' in error && typeof error.modbusCode === 'number') {
          resolve(exceptionOutcome(error.modbusCode));
        } else reject(error);
      });
    });
    try {
      return (await unlessAborted(ended, expired)) ?? TIMEOUT;
    } finally {
      this.#port.end();
      this.#quietSince = this.#clock.now();
    }
  }
}

function map<T, R>(outcome: Outcome<T>, result: (value: T) => R): Outcome<R> {
  return outcome.ok ? { ok: true, result: result(outcome.result) } : outcome;
}

/** A reply to FC 1 or 2 carries whole bytes: the bits past `count` are padding. */
function bits(outcome: Outcome<{ data: boolean[] }>, count: number): Outcome<boolean[]> {
  return map(outcome, (reply) => reply.data.slice(0, count));
}
