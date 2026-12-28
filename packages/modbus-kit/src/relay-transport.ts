import {
  address,
  remaining,
  remoteDevice,
  signalFor,
  tail,
  type CallOutcome,
  type Deadline,
  type DriverId,
  type InstanceContext,
  type RemoteDevice,
  type ResponseError,
} from '@kapsle/module-sdk';

import { checkLimits, type ModbusRequest } from './check-limits.js';
import { followTarget } from './follow-target.js';
import { unlessAborted } from './line-lock.js';
import { lineState } from './line-state.js';
import type { ModbusExceptionKind } from './modbus-exception-kind.js';
import { isAnswer } from './modbus-exception.js';
import type { ModbusHealth } from './modbus-health.js';
import { MODBUS_RAW, type ModbusRaw, type ModbusRawHealth } from './modbus-raw.js';
import type { ModbusRequestBase } from './modbus-request-base.js';
import type { ModbusTransport } from './modbus-transport.js';

type Outcome<R> = CallOutcome<R, ModbusExceptionKind>;

const UNKNOWN: ModbusHealth = { state: 'unknown', consecutiveFailures: 0, lastSuccessAt: null };
const STATES = ['unknown', 'probing', 'online', 'degraded', 'offline'] as const;

function unreachable(detail: string) {
  return { ok: false, kind: 'unreachable', detail } as const;
}

function isResponseError(error: unknown): error is ResponseError {
  return typeof error === 'object' && error !== null && 'kind' in error;
}

/**
 * The outcome of a `CALL` the owner did not answer itself (05 §8): `unreachable` when it was not
 * sent, `timeout` when a write may have been applied.
 *
 * @throws `error` itself for anything else: a bug of one side
 */
function lost(error: unknown): Outcome<never> {
  if (isResponseError(error)) {
    if (error.kind === 'not-ready' || error.kind === 'unknown-address') {
      return unreachable(`the owner of the line answered ${error.kind}`);
    }
    if (error.kind === 'deadline-exceeded' || error.kind === 'link-down') {
      return { ok: false, kind: 'timeout', detail: `no answer of the owner: ${error.kind}` };
    }
  }
  throw error;
}

function copyOf({ state, consecutiveFailures, lastSuccessAt }: ModbusRawHealth): ModbusHealth {
  return {
    state: STATES.find((known) => known === state) ?? 'offline',
    consecutiveFailures,
    lastSuccessAt: lastSuccessAt ?? null,
  };
}

/** The wire's arrays are `readonly`; `ModbusTransport` gives the caller its own. */
function copied<T>(outcome: Outcome<readonly T[]>): Outcome<T[]> {
  return outcome.ok ? { ok: true, result: [...outcome.result] } : outcome;
}

/** The facade of `modbus-relay`: each request is a `CALL` on the owner's `MODBUS_RAW` (11 §4). */
export class RelayTransport implements ModbusTransport {
  readonly #ctx: InstanceContext;
  readonly #driver: DriverId;
  readonly #owner: RemoteDevice<ModbusRaw['fields']>['fields'];
  /** Ends the watch; absent while the facade is not open. */
  #unfollow: (() => void) | undefined;
  /** Absent until the check has a result. */
  #matched: boolean | undefined;
  /** A copy of each asked unit's health, with the number of the update that made it. */
  readonly #units = new Map<number, { readonly health: ModbusHealth; readonly update: number }>();
  #updates = 0;
  #lineFailures = 0;

  constructor(driver: DriverId, ctx: InstanceContext) {
    this.#ctx = ctx;
    this.#driver = driver;
    this.#owner = remoteDevice(ctx, address(driver, tail('raw')), MODBUS_RAW).fields;
  }

  open(): Promise<void> {
    this.#unfollow ??= followTarget(this.#ctx, this.#driver, (matched) => {
      this.#matched = matched;
    });
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.#unfollow?.();
    this.#unfollow = undefined;
    this.#matched = undefined;
    return Promise.resolve();
  }

  async readCoils(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<Outcome<boolean[]>> {
    const call = { ...req, method: 'readCoils' } as const;
    return copied(await this.#request(call, () => this.#owner.readCoils.call(req, req.deadline)));
  }

  async readDiscreteInputs(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<Outcome<boolean[]>> {
    const call = { ...req, method: 'readDiscreteInputs' } as const;
    return copied(
      await this.#request(call, () => this.#owner.readDiscreteInputs.call(req, req.deadline)),
    );
  }

  async readHoldingRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<Outcome<number[]>> {
    const call = { ...req, method: 'readHoldingRegisters' } as const;
    return copied(
      await this.#request(call, () => this.#owner.readHoldingRegisters.call(req, req.deadline)),
    );
  }

  async readInputRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<Outcome<number[]>> {
    const call = { ...req, method: 'readInputRegisters' } as const;
    return copied(
      await this.#request(call, () => this.#owner.readInputRegisters.call(req, req.deadline)),
    );
  }

  writeSingleCoil(req: ModbusRequestBase & { readonly value: boolean }): Promise<Outcome<boolean>> {
    const call = { ...req, method: 'writeSingleCoil' } as const;
    return this.#request(call, () => this.#owner.writeSingleCoil.call(req, req.deadline));
  }

  writeSingleRegister(
    req: ModbusRequestBase & { readonly value: number },
  ): Promise<Outcome<number>> {
    const call = { ...req, method: 'writeSingleRegister' } as const;
    return this.#request(call, () => this.#owner.writeSingleRegister.call(req, req.deadline));
  }

  writeMultipleCoils(
    req: ModbusRequestBase & { readonly values: boolean[] },
  ): Promise<Outcome<void>> {
    const call = { ...req, method: 'writeMultipleCoils' } as const;
    return this.#request(call, () => this.#owner.writeMultipleCoils.call(req, req.deadline));
  }

  writeMultipleRegisters(
    req: ModbusRequestBase & { readonly values: number[] },
  ): Promise<Outcome<void>> {
    const call = { ...req, method: 'writeMultipleRegisters' } as const;
    return this.#request(call, () => this.#owner.writeMultipleRegisters.call(req, req.deadline));
  }

  updateRegister(
    req: ModbusRequestBase & { readonly mask: number; readonly value: number },
  ): Promise<Outcome<number>> {
    const call = { ...req, method: 'updateRegister' } as const;
    return this.#request(call, () => this.#owner.updateRegister.call(req, req.deadline));
  }

  health(unitId?: number): ModbusHealth {
    const noMatch = this.#matched === false;
    if (unitId !== undefined) {
      const health = this.#units.get(unitId)?.health ?? UNKNOWN;
      return noMatch ? { ...health, state: 'offline' } : health;
    }
    const units = [...this.#units.values()].map((unit) => unit.health);
    const successes = units.flatMap((unit) => unit.lastSuccessAt ?? []);
    return {
      state: noMatch ? 'offline' : lineState(units.map((unit) => unit.state)),
      consecutiveFailures: this.#lineFailures,
      lastSuccessAt: successes.sort((a, b) => a.getTime() - b.getTime()).at(-1) ?? null,
    };
  }

  async #request<R>(call: ModbusRequest, send: () => Promise<Outcome<R>>): Promise<Outcome<R>> {
    checkLimits(call);
    const { unitId, deadline } = call;
    if (this.#matched !== true) {
      this.#offline(unitId);
      return unreachable('the owner of the line is not there or not a Raw Relay Driver');
    }
    const down = this.#ctx.messaging
      .links()
      .some(({ driver, up }) => driver === this.#driver && !up);
    if (down) {
      this.#offline(unitId);
      return unreachable('the link to the owner of the line is down');
    }
    let outcome: Outcome<R>;
    try {
      outcome = await send();
    } catch (error) {
      outcome = lost(error);
    }
    if (isAnswer(outcome)) {
      this.#lineFailures = 0;
      this.#copy(unitId, {
        state: 'online',
        consecutiveFailures: 0,
        lastSuccessAt: this.#ctx.calendar.now(),
      });
    } else {
      this.#lineFailures += 1;
      await this.#readHealth(unitId, deadline);
    }
    return outcome;
  }

  /** Waits no longer than `deadline`; a later answer still updates the copy. */
  async #readHealth(unitId: number, deadline: Deadline | undefined): Promise<void> {
    this.#updates += 1;
    const update = this.#updates;
    const read = this.#owner.health.call({ unitId }).then(
      (outcome) => {
        if (outcome.ok) this.#copy(unitId, copyOf(outcome.result), update);
        else this.#offline(unitId, update);
      },
      // The owner of the wire is not there.
      () => {
        this.#offline(unitId, update);
      },
    );
    if (deadline === undefined) await read;
    else if (remaining(this.#ctx.clock, deadline) > 0) {
      await unlessAborted(read, signalFor(this.#ctx.clock, deadline));
    }
  }

  /** A read overtaken by a newer update of the unit is dropped. */
  #copy(unitId: number, health: ModbusHealth, update?: number): void {
    const made = update ?? (this.#updates += 1);
    if (made < (this.#units.get(unitId)?.update ?? 0)) return;
    this.#units.set(unitId, { health, update: made });
  }

  #offline(unitId: number, update?: number): void {
    const held = this.#units.get(unitId)?.health ?? UNKNOWN;
    this.#copy(unitId, { ...held, state: 'offline' }, update);
  }
}
