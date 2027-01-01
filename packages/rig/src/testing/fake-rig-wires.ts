import type { Name } from '../name.js';
import { relayContact } from '../relay-contact.js';
import type { RigFile } from '../rig-file.js';
import type { FakeDutSsh } from './fake-dut-ssh.js';
import type { FakeHostIo } from './fake-host-io.js';

interface Connection {
  readonly from: Name;
  to: Name;
  readonly invert: boolean;
}

/**
 * The wires and loops of a `rig.yaml` between the two fakes: an output moves the inputs it is wired
 * to. A digital output without power leaves its inverted input lit, as its resistor does
 * (test-rig/01 §2.6).
 */
export class FakeRigWires {
  readonly #io: FakeHostIo;
  readonly #ssh: FakeDutSsh;
  #connections: Connection[];
  readonly #inputs: ReadonlySet<Name>;
  readonly #held = new Map<Name, boolean | number>();
  readonly #distorted = new Map<Name, (volts: number) => number>();
  readonly #last = new Map<Name, boolean | number>();

  /** @param opts `delayMs`: from an output to its input, on `setTimeout`; 0 is at once */
  constructor(opts: {
    readonly file: Pick<RigFile, 'wires' | 'loops'>;
    readonly io: FakeHostIo;
    readonly ssh: FakeDutSsh;
    readonly delayMs?: number;
  }) {
    const { file, io, ssh, delayMs = 0 } = opts;
    this.#io = io;
    this.#ssh = ssh;
    this.#connections = [
      ...file.wires.map(({ from, to, invert }) => ({ from, to, invert })),
      ...file.loops.map(({ from, to }) => ({ from, to, invert: false })),
    ];
    this.#inputs = new Set(this.#connections.map(({ to }) => to));
    const update = () => {
      this.#update(delayMs);
    };
    io.onRelay(update);
    io.onAnalogOut(update);
    ssh.onOutput(update);
    this.#update(0);
  }

  /** The input no longer follows the output. Both names as in `rig.yaml`. */
  break(from: Name, to: Name): void {
    const broken = this.#connection(from, to);
    this.#connections = this.#connections.filter((connection) => connection !== broken);
    this.#update(0);
  }

  /** Each of the two outputs, named as in `rig.yaml`, moves the input of the other. */
  swap(first: Name, second: Name): void {
    const a = this.#connection(first);
    const b = this.#connection(second);
    [a.to, b.to] = [b.to, a.to];
    this.#update(0);
  }

  /** The input keeps this value, whatever the outputs do. */
  hold(input: Name, value: boolean | number): void {
    this.#checkInput(input);
    this.#held.set(input, value);
    this.#update(0);
  }

  /** What an analog input measures, from the volts on its wire. */
  distort(input: Name, measure: (volts: number) => number): void {
    this.#checkInput(input);
    this.#distorted.set(input, measure);
    this.#update(0);
  }

  #checkInput(input: Name): void {
    if (!this.#inputs.has(input)) throw new Error(`no wire ends at ${input}`);
  }

  #connection(from: Name, to?: Name): Connection {
    const found = this.#connections.find(
      (connection) => connection.from === from && (to === undefined || connection.to === to),
    );
    if (found === undefined) throw new Error(`no wire ${from} → ${to ?? 'an input'}`);
    return found;
  }

  #update(delayMs: number): void {
    for (const input of this.#inputs) {
      const value = this.#valueAt(input);
      if (this.#last.get(input) === value) continue;
      this.#last.set(input, value);
      if (delayMs === 0) {
        this.#set(input, value);
      } else {
        setTimeout(() => {
          this.#set(input, value);
        }, delayMs);
      }
    }
  }

  #set(input: Name, value: boolean | number): void {
    if (!input.startsWith('MC.01.')) this.#ssh.setInput(input, value);
    else if (typeof value === 'boolean') this.#io.setInput(input, value);
    else this.#io.setAnalogIn(input, value);
  }

  #valueAt(input: Name): boolean | number {
    const held = this.#held.get(input);
    if (held !== undefined) return held;
    const sources = this.#connections.filter(({ to }) => to === input);
    if (!input.includes('.AI.')) {
      return sources.some(({ from, invert }) => (this.#output(from) === true) !== invert);
    }
    const volts = Math.max(0, ...sources.map(({ from }) => Number(this.#output(from))));
    return this.#distorted.get(input)?.(volts) ?? volts;
  }

  #output(from: Name): boolean | number {
    const contact = relayContact(from);
    if (contact !== undefined) {
      return this.#io.relaysOn.includes(contact.relay) === contact.closedWhen;
    }
    return from.startsWith('MC.01.') ? this.#io.volts(from) : this.#ssh.output(from);
  }
}
