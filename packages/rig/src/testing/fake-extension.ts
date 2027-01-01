import type { Name } from '../name.js';

/** An extension that the self-check reaches by `mbpoll`. */
export type FakeExtensionName = 'IE.02' | 'IE.03';

/** Where the channels are (test-rig/02 §3.2), and how many (Extension_xS51, Extension_xS11). */
const LAYOUT = {
  'IE.02': { ro: 5, di: 4, firstDi: 5, analog: 4 },
  'IE.03': { ro: 13, di: 12, firstDi: 13, analog: 0 },
} as const;

/** Of the first analog channel (test-rig/02 §3.2). */
const FIRST_AO = 2;
const FIRST_AI = 6;
const FIRST_AI_MODE = 1019;

/** The value of the mode register for volts (test-rig/02 §3.2). */
const VOLTS_MODE = 1;

const nameOf = (extension: Name, signal: string, index: number): Name =>
  `${extension}.${signal}.${String(index + 1).padStart(2, '0')}`;

/** `index`, when it is one of `count`. */
const within = (index: number, count: number) =>
  Number.isInteger(index) && index >= 0 && index < count ? index : undefined;

/**
 * The coils and registers of an extension. Its analog inputs start in another mode than volts, and
 * read 0 until the mode is set.
 */
export class FakeExtension {
  readonly #name: FakeExtensionName;
  readonly #inputs = new Map<Name, boolean | number>();
  readonly #outputs = new Map<Name, boolean | number>();
  readonly #modes = new Map<number, number>();

  constructor(name: FakeExtensionName) {
    const { di, analog } = LAYOUT[name];
    this.#name = name;
    for (let i = 0; i < di; i++) this.#inputs.set(nameOf(name, 'DI', i), false);
    for (let i = 0; i < analog; i++) this.#inputs.set(nameOf(name, 'AI', i), 0);
    this.restart();
  }

  outputs(): ReadonlyMap<Name, boolean | number> {
    return new Map(this.#outputs);
  }

  /** `false` when there is no such input. */
  setInput(name: Name, value: boolean | number): boolean {
    if (!this.#inputs.has(name)) return false;
    this.#inputs.set(name, value);
    return true;
  }

  /** Outputs and modes as after a start. */
  restart(): void {
    const { ro, analog } = LAYOUT[this.#name];
    for (let i = 0; i < ro; i++) this.#outputs.set(nameOf(this.#name, 'RO', i), false);
    for (let i = 0; i < analog; i++) this.#outputs.set(nameOf(this.#name, 'AO', i), 0);
    this.#modes.clear();
  }

  /** `undefined`: the extension refuses the address. */
  readCoil(address: number): number | undefined {
    const { ro, di, firstDi } = LAYOUT[this.#name];
    const relay = within(address, ro);
    if (relay !== undefined) return Number(this.#outputs.get(nameOf(this.#name, 'RO', relay)));
    const input = within(address - firstDi, di);
    if (input === undefined) return undefined;
    return Number(this.#inputs.get(nameOf(this.#name, 'DI', input)));
  }

  /** `false`: the extension refuses the address or the value. */
  writeCoil(address: number, value: number): boolean {
    const relay = within(address, LAYOUT[this.#name].ro);
    if (relay === undefined || (value !== 0 && value !== 1)) return false;
    this.#outputs.set(nameOf(this.#name, 'RO', relay), value === 1);
    return true;
  }

  /** An analog input, in volts. `undefined`: no float starts at this address. */
  readFloat(address: number): number | undefined {
    const input = within((address - FIRST_AI) / 2, LAYOUT[this.#name].analog);
    if (input === undefined) return undefined;
    if (this.#modes.get(input) !== VOLTS_MODE) return 0;
    return Number(this.#inputs.get(nameOf(this.#name, 'AI', input)));
  }

  /** An analog output, or the mode of an analog input. `false`: refused. */
  writeHolding(address: number, value: number): boolean {
    const { analog } = LAYOUT[this.#name];
    const mode = within(address - FIRST_AI_MODE, analog);
    if (mode !== undefined) {
      this.#modes.set(mode, value);
      return true;
    }
    const output = within(address - FIRST_AO, analog);
    if (output === undefined || !(Number.isInteger(value) && value >= 0 && value <= 4000)) {
      return false;
    }
    // 0–4000 for 0–10 V (test-rig/02 §3.2).
    this.#outputs.set(nameOf(this.#name, 'AO', output), value / 400);
    return true;
  }
}
