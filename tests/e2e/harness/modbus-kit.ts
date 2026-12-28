import { setImmediate } from 'node:timers/promises';
import {
  createModbusTransport,
  type ModbusExceptionKind,
  type ModbusTransport,
  type ModbusTransportConfig,
} from '@kapsle/modbus-kit';
import type { ModbusTransportHarness } from '@kapsle/modbus-kit/testing/contract';
import { millis, SystemClock, type Clock, type Millis } from '@kapsle/module-sdk';
import { fakeContext, type FakeClock } from '@kapsle/module-sdk/testing';
import { startSim, type Endpoint, type Sim } from '@kapsle/simulator';

/** Sleeps below this are the engine's t3.5 pauses; `skipPauses` leaves them out. */
const PAUSE_MS = 5;

interface Sleeper {
  readonly due: number;
  readonly wake: () => void;
}

/**
 * A clock that runs with the real one, for I/O that takes real time, and that `advance` can move
 * ahead. With `skipPauses`, a short sleep moves the clock and does not wait.
 */
export class RunningClock implements Clock, Pick<FakeClock, 'advance'> {
  readonly #system = new SystemClock();
  readonly #sleepers = new Set<Sleeper>();
  readonly #skipPauses: boolean;
  #ahead = 0;

  constructor(opts: { readonly skipPauses?: boolean } = {}) {
    this.#skipPauses = opts.skipPauses ?? false;
  }

  now(): Millis {
    return millis(this.#system.now() + this.#ahead);
  }

  sleep(ms: Millis, signal?: AbortSignal): Promise<void> {
    if (this.#skipPauses && ms < PAUSE_MS) {
      this.#ahead += ms;
      return setImmediate();
    }
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const timer = new AbortController();
      const end = (): void => {
        this.#sleepers.delete(sleeper);
        signal?.removeEventListener('abort', abort);
        timer.abort();
      };
      const abort = (): void => {
        end();
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- 07 §4.1: the reason as given
        reject(signal?.reason);
      };
      const sleeper: Sleeper = {
        due: this.now() + ms,
        wake: () => {
          end();
          resolve();
        },
      };
      this.#sleepers.add(sleeper);
      signal?.addEventListener('abort', abort, { once: true });
      this.#system.sleep(ms, timer.signal).then(sleeper.wake, () => undefined);
    });
  }

  async advance(ms: Millis): Promise<void> {
    this.#ahead += ms;
    const now = this.now();
    const due = [...this.#sleepers].filter((s) => s.due <= now).sort((a, b) => a.due - b.due);
    for (const sleeper of due) sleeper.wake();
    await setImmediate();
  }
}

type Tuning = Pick<
  Extract<ModbusTransportConfig, { kind: 'modbus-tcp' }>,
  'timeoutMs' | 'maxFailures' | 'probeMs'
>;

function transportConfig(endpoint: Endpoint, tuning: Tuning): ModbusTransportConfig {
  return endpoint.kind === 'serial'
    ? { kind: 'modbus-rtu', path: endpoint.path, baudRate: 115200, ...tuning }
    : { kind: 'modbus-tcp', host: endpoint.host, port: endpoint.port, ...tuning };
}

export interface SimulatedModbus {
  readonly sim: Sim;
  /** Open. */
  readonly transport: ModbusTransport;
  readonly clock: RunningClock;
  readonly close: () => Promise<void>;
}

/** The real engine and its line on a new simulated line, without units unless given. */
export async function startModbusEngine(
  kind: 'tcp' | 'serial',
  tuning: Tuning,
  clockOptions: { readonly skipPauses?: boolean } = {},
  units: Parameters<typeof startSim>[0]['units'] = [],
): Promise<SimulatedModbus> {
  const sim = await startSim({ transport: kind, units });
  const clock = new RunningClock(clockOptions);
  const ctx = { ...fakeContext(), clock };
  let transport: ModbusTransport | undefined;
  const close = async (): Promise<void> => {
    await transport?.close();
    await sim.close();
  };
  try {
    transport = createModbusTransport(transportConfig(sim.endpoint, tuning), ctx);
    await transport.open();
  } catch (error) {
    await close();
    throw error;
  }
  return { sim, transport, clock, close };
}

/** The codes of the Modbus application protocol §7; 9 is none of them. */
const EXCEPTION_CODES: Readonly<Record<ModbusExceptionKind, number>> = {
  'illegal-function': 1,
  'illegal-data-address': 2,
  'illegal-data-value': 3,
  'slave-device-failure': 4,
  acknowledge: 5,
  'slave-device-busy': 6,
  'negative-acknowledge': 7,
  'memory-parity-error': 8,
  'gateway-path-unavailable': 10,
  'gateway-target-device-failed-to-respond': 11,
  'unknown-exception': 9,
};

/** The contract's harness: the real engine over units of the simulator (basics/03 §1.2.7). */
export async function startSimulatedModbus(
  kind: 'tcp' | 'serial',
): Promise<ModbusTransportHarness> {
  const tuning = { timeoutMs: 250, maxFailures: 2, probeMs: 2000 };
  const { sim, transport, clock, close } = await startModbusEngine(kind, tuning);
  return {
    transport,
    clock,
    maxFailures: tuning.maxFailures,
    probeMs: millis(tuning.probeMs),
    unit: (id, memory) => {
      sim.addUnit(id, memory);
    },
    fail: (id, exception) => {
      sim.unit(id).fault('exception', { code: EXCEPTION_CODES[exception] });
    },
    gone: (id) => {
      sim.unit(id).gone();
    },
    back: (id) => {
      sim.unit(id).back();
    },
    close,
  };
}
