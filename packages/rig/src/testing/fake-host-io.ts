import type { HostIo } from '../host-io.js';
import type { Name } from '../name.js';
import type { FakeRigCall } from './fake-rig-call.js';

/** `MC.01.RO.01` … as many as the board has (test-rig/01 §1.2, §1.3). */
function numbered(prefix: string, count: number): Name[] {
  return Array.from({ length: count }, (_, i) => `${prefix}.${String(i + 1).padStart(2, '0')}`);
}

function valueOf<T>(values: ReadonlyMap<Name, T>, name: Name): T {
  const value = values.get(name);
  if (value === undefined) throw new Error(`the host has no ${name} of this kind`);
  return value;
}

/**
 * The boards of the host, without the wires: a relay does not move an input. At the start the
 * relays are off, the inputs dark and all voltages 0.
 */
export class FakeHostIo implements HostIo {
  /** Every call in order, failed ones too. */
  readonly calls: FakeRigCall[];
  readonly #relays = new Map<Name, boolean>(
    ['MC.01.RO', 'IE.01.RO', 'IE.05.RO'].flatMap((p) => numbered(p, 8)).map((n) => [n, false]),
  );
  readonly #inputs = new Map<Name, boolean>(numbered('MC.01.DI', 12).map((n) => [n, false]));
  readonly #analogIns = new Map<Name, number>(numbered('MC.01.AI', 2).map((n) => [n, 0]));
  readonly #analogOuts = new Map<Name, number>(numbered('MC.01.AO', 1).map((n) => [n, 0]));
  readonly #failing = new Map<Name, number>();
  readonly #listeners: ((name: Name, on: boolean) => void)[] = [];
  readonly #voltsListeners: ((name: Name, volts: number) => void)[] = [];

  /** @param opts `calls`: a log to share with another fake, for the order between them */
  constructor(opts: { readonly calls?: FakeRigCall[] } = {}) {
    this.calls = opts.calls ?? [];
  }

  /** The relays that are on. */
  get relaysOn(): readonly Name[] {
    return [...this.#relays].filter(([, on]) => on).map(([name]) => name);
  }

  /** What `analogOut` set. */
  volts(name: Name): number {
    return valueOf(this.#analogOuts, name);
  }

  setInput(name: Name, lit: boolean): void {
    valueOf(this.#inputs, name);
    this.#inputs.set(name, lit);
  }

  setAnalogIn(name: Name, volts: number): void {
    valueOf(this.#analogIns, name);
    this.#analogIns.set(name, volts);
  }

  /** The next `times` calls for this name reject and change nothing. */
  fail(name: Name, times = 1): void {
    this.#failing.set(name, times);
  }

  /** Called when a relay changes. */
  onRelay(listener: (name: Name, on: boolean) => void): void {
    this.#listeners.push(listener);
  }

  /** Called when an analog output is set. */
  onAnalogOut(listener: (name: Name, volts: number) => void): void {
    this.#voltsListeners.push(listener);
  }

  relay(name: Name, on: boolean): Promise<void> {
    return this.#call({ op: 'relay', name, on }, () => {
      if (valueOf(this.#relays, name) === on) return;
      this.#relays.set(name, on);
      for (const listener of this.#listeners) listener(name, on);
    });
  }

  input(name: Name): Promise<boolean> {
    return this.#call({ op: 'input', name }, () => valueOf(this.#inputs, name));
  }

  analogIn(name: Name): Promise<number> {
    return this.#call({ op: 'analogIn', name }, () => valueOf(this.#analogIns, name));
  }

  analogOut(name: Name, volts: number): Promise<void> {
    return this.#call({ op: 'analogOut', name, volts }, () => {
      valueOf(this.#analogOuts, name);
      if (!(volts >= 0 && volts <= 10)) {
        throw new Error(`${name}: ${String(volts)} V is not 0–10 V`);
      }
      this.#analogOuts.set(name, volts);
      for (const listener of this.#voltsListeners) listener(name, volts);
    });
  }

  /** Logs the call, and runs `work` unless `fail` said no. An error rejects. */
  #call<T>(call: FakeRigCall & { readonly name: Name }, work: () => T): Promise<T> {
    this.calls.push(call);
    return new Promise((resolve) => {
      const left = this.#failing.get(call.name) ?? 0;
      if (left > 0) {
        this.#failing.set(call.name, left - 1);
        throw new Error(`scripted: ${call.name} fails`);
      }
      resolve(work());
    });
  }
}
