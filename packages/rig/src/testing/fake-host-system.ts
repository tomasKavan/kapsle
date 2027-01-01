import { parseArgs } from 'node:util';

import type { HostSystem } from '../host-system.js';
import type { FakeDelay } from './fake-dut-ssh.js';

/** One call the code under test made to `FakeHostSystem`. */
export type FakeSystemCall =
  | { readonly op: 'readFile' | 'list'; readonly path: string }
  | { readonly op: 'writeFile'; readonly path: string; readonly content: string }
  | { readonly op: 'run'; readonly command: string; readonly args: readonly string[] };

export interface FakeHostSystemOptions {
  /** I²C address to the number of its gpiochip. A chip that is left out does not answer. */
  readonly relayChips?: Readonly<Record<number, number>>;
  /** Number of the gpiochip with the pins of the Raspberry Pi. */
  readonly pinChip?: number | 'missing';
  /** Number of the IIO device of the MCP3422. Another device is always there. */
  readonly analogChip?: number | 'missing';
  /** Is channel 0 exported at the start? By default it is not, as after a boot. */
  readonly pwm?: 'exported' | 'not-exported' | 'missing';
  /** From the export until the files of the channel are there; 0 ms by default. */
  readonly pwmAppears?: FakeDelay;
  /** From then until the user may write them; 0 ms by default. */
  readonly pwmWritable?: FakeDelay;
}

/** The files of PWM channel 0; times in ns. */
export interface FakePwm {
  readonly period: number;
  readonly dutyCycle: number;
  readonly enabled: boolean;
}

const I2C = '/sys/bus/i2c/devices';
const IIO = '/sys/bus/iio/devices';
const PWM = '/sys/class/pwm/pwmchip0';
/** The chips that `setup-host.sh` loads. The folder of a device is there even when it is silent. */
const LOADED_ADDRESSES = [0x20, 0x21, 0x25];
const LINES_PER_RELAY_CHIP = 8;

/**
 * The Raspberry Pi with the kernel drivers of the Unipi 1.1 and both EMO-R8, and the commands of
 * libgpiod 2. At the start all lines of the relay chips are low, all pins of the Pi are high when
 * pulled up, and the analog channels read 0. Waits use `setTimeout`.
 */
export class FakeHostSystem implements HostSystem {
  /** Every call in order, failed ones too. */
  readonly calls: FakeSystemCall[] = [];
  readonly #relayChips: ReadonlyMap<number, { readonly chip: number; readonly lines: boolean[] }>;
  readonly #pinChip: number | 'missing';
  readonly #analogChip: number | 'missing';
  readonly #pwmAppears: FakeDelay;
  readonly #pwmWritable: FakeDelay;
  readonly #lowPins = new Set<number>();
  readonly #analog = [
    { raw: 0, scale: 0.001 },
    { raw: 0, scale: 0.001 },
  ];
  readonly #scripts: {
    readonly when: (call: FakeSystemCall) => boolean;
    readonly outcome: string | Error;
  }[] = [];
  #pwm: FakePwm = { period: 0, dutyCycle: 0, enabled: false };
  #pwmState: 'missing' | 'not-exported' | 'exporting' | 'read-only' | 'ready';

  constructor(options: FakeHostSystemOptions = {}) {
    // not in the order of the addresses, as on the real host
    const relayChips = options.relayChips ?? { 0x20: 4, 0x21: 2, 0x25: 3 };
    this.#relayChips = new Map(
      Object.entries(relayChips).map(([address, chip]) => [
        Number(address),
        { chip, lines: Array.from({ length: LINES_PER_RELAY_CHIP }, () => false) },
      ]),
    );
    this.#pinChip = options.pinChip ?? 0;
    this.#analogChip = options.analogChip ?? 1;
    this.#pwmAppears = options.pwmAppears ?? 0;
    this.#pwmWritable = options.pwmWritable ?? 0;
    const pwm = options.pwm ?? 'not-exported';
    this.#pwmState = pwm === 'exported' ? 'ready' : pwm;
  }

  /** The levels of GP0 … GP7 of a relay chip; `true` is high. */
  relayLines(address: number): readonly boolean[] {
    const found = this.#relayChips.get(address);
    if (found === undefined) throw new Error(`no relay chip at 0x${address.toString(16)}`);
    return [...found.lines];
  }

  /** Pulls a pin of the Raspberry Pi low, as a lit input does, or lets it go. */
  setLow(gpio: number, low: boolean): void {
    if (low) this.#lowPins.add(gpio);
    else this.#lowPins.delete(gpio);
  }

  /** What a channel of the analog chip shows. */
  setAnalog(channel: 0 | 1, raw: number, scale = 0.001): void {
    this.#analog[channel] = { raw, scale };
  }

  /** PWM channel 0; `undefined` while it has no files. */
  get pwm(): FakePwm | undefined {
    return this.#pwmHasFiles() ? this.#pwm : undefined;
  }

  /** From now on these calls reject and change nothing. */
  fail(when: (call: FakeSystemCall) => boolean, message: string): void {
    this.#scripts.unshift({ when, outcome: new Error(message) });
  }

  /** From now on these calls of `readFile` and `run` give `text` and change nothing. */
  answer(when: (call: FakeSystemCall) => boolean, text: string): void {
    this.#scripts.unshift({
      when: (call) => (call.op === 'readFile' || call.op === 'run') && when(call),
      outcome: text,
    });
  }

  readFile(path: string): Promise<string> {
    return this.#call({ op: 'readFile', path }, () => {
      const content = this.#files().get(path);
      if (content === undefined) throw noSuchFile(path);
      return content;
    });
  }

  async writeFile(path: string, content: string): Promise<void> {
    await this.#call({ op: 'writeFile', path, content }, () => {
      this.#write(path, content.trim());
      return '';
    });
  }

  async list(path: string): Promise<readonly string[]> {
    const names = await this.#call({ op: 'list', path }, () => {
      const folder = `${path.replace(/\/+$/, '')}/`;
      const inside = [...this.#files().keys()].filter((file) => file.startsWith(folder));
      if (inside.length === 0) throw noSuchFile(path);
      return inside.map((file) => file.slice(folder.length).split('/')[0]).join('\n');
    });
    return [...new Set(names.split('\n'))];
  }

  run(command: string, args: readonly string[]): Promise<string> {
    return this.#call({ op: 'run', command, args }, () => {
      switch (command) {
        case 'gpiodetect':
          return this.#gpiodetect();
        case 'gpioget':
          return this.#gpioget(args);
        case 'gpioset':
          return this.#gpioset(args);
        default:
          throw new Error(`spawn ${command} ENOENT`);
      }
    });
  }

  /** Logs the call, and runs `work` unless a script decides. An error rejects. */
  #call(call: FakeSystemCall, work: () => string): Promise<string> {
    this.calls.push(call);
    return new Promise((resolve) => {
      const script = this.#scripts.find(({ when }) => when(call));
      if (script?.outcome instanceof Error) throw script.outcome;
      resolve(script?.outcome ?? work());
    });
  }

  /** Every file there is now, with its content. */
  #files(): ReadonlyMap<string, string> {
    const files = new Map<string, string>();
    for (const address of new Set([...LOADED_ADDRESSES, ...this.#relayChips.keys()])) {
      const device = `${I2C}/1-${address.toString(16).padStart(4, '0')}`;
      files.set(`${device}/name`, 'mcp23008\n');
      const chip = this.#relayChips.get(address)?.chip;
      if (chip === undefined) continue;
      files.set(`${device}/gpiochip${String(chip)}/dev`, `254:${String(chip)}\n`);
      // the old interface of the kernel counts in another way
      files.set(`${device}/gpio/gpiochip${String(600 - chip * 8)}/label`, 'mcp23008\n');
    }

    files.set(`${IIO}/iio:device${this.#analogChip === 0 ? '1' : '0'}/name`, 'other\n');
    if (this.#analogChip !== 'missing') {
      const device = `${IIO}/iio:device${String(this.#analogChip)}`;
      files.set(`${device}/name`, 'mcp3422\n');
      this.#analog.forEach(({ raw, scale }, i) => {
        files.set(`${device}/in_voltage${String(i)}_raw`, `${String(raw)}\n`);
        files.set(`${device}/in_voltage${String(i)}_scale`, `${scale.toFixed(9)}\n`);
      });
    }

    if (this.#pwmState !== 'missing') {
      files.set(`${PWM}/export`, '');
      files.set(`${PWM}/npwm`, '2\n');
    }
    if (this.#pwmHasFiles()) {
      files.set(`${PWM}/pwm0/period`, `${String(this.#pwm.period)}\n`);
      files.set(`${PWM}/pwm0/duty_cycle`, `${String(this.#pwm.dutyCycle)}\n`);
      files.set(`${PWM}/pwm0/enable`, this.#pwm.enabled ? '1\n' : '0\n');
    }
    return files;
  }

  #write(path: string, content: string): void {
    if (!this.#files().has(path)) throw noSuchFile(path);
    if (path === `${PWM}/export`) {
      this.#export(content);
      return;
    }
    if (!path.startsWith(`${PWM}/pwm0/`) || this.#pwmState !== 'ready') {
      throw new Error(`EACCES: permission denied, open '${path}'`);
    }

    const value = /^\d+$/.test(content) ? Number(content) : Number.NaN;
    const next = {
      [`${PWM}/pwm0/period`]: { ...this.#pwm, period: value },
      [`${PWM}/pwm0/duty_cycle`]: { ...this.#pwm, dutyCycle: value },
      [`${PWM}/pwm0/enable`]: { ...this.#pwm, enabled: value === 1 },
    }[path];
    // the kernel refuses a duty cycle above the period, and an enabled channel without a period
    if (
      next === undefined ||
      Number.isNaN(value) ||
      next.dutyCycle > next.period ||
      (next.enabled && next.period === 0)
    ) {
      throw new Error('EINVAL: invalid argument, write');
    }
    this.#pwm = next;
  }

  #export(channel: string): void {
    if (channel !== '0') throw new Error('stand-in: only channel 0 is on GPIO 18');
    if (this.#pwmState !== 'not-exported') throw new Error('EBUSY: resource busy, write');
    this.#pwmState = 'exporting';
    after(this.#pwmAppears, () => {
      this.#pwmState = 'read-only';
      after(this.#pwmWritable, () => {
        this.#pwmState = 'ready';
      });
    });
  }

  #pwmHasFiles(): boolean {
    return this.#pwmState === 'read-only' || this.#pwmState === 'ready';
  }

  #gpiodetect(): string {
    const chips = [...this.#relayChips.values()].map(({ chip }) => ({
      chip,
      text: `gpiochip${String(chip)} [mcp23008] (${String(LINES_PER_RELAY_CHIP)} lines)\n`,
    }));
    if (this.#pinChip !== 'missing') {
      const chip = this.#pinChip;
      chips.push({ chip, text: `gpiochip${String(chip)} [pinctrl-bcm2711] (58 lines)\n` });
    }
    return chips
      .sort((a, b) => a.chip - b.chip)
      .map(({ text }) => text)
      .join('');
  }

  #gpioget(args: readonly string[]): string {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        chip: { type: 'string', short: 'c' },
        bias: { type: 'string', short: 'b' },
        'active-low': { type: 'boolean', short: 'l' },
        numeric: { type: 'boolean' },
      },
    });
    if (chipNumber(values.chip) !== this.#pinChip) {
      throw new Error('stand-in: not the chip of the inputs');
    }
    const answers = positionals.map((line) => {
      // a lit optocoupler pulls the pin low; without a pull-up the pin is never high
      const high = values.bias === 'pull-up' && !this.#lowPins.has(Number(line));
      const active = high !== (values['active-low'] ?? false);
      if (values.numeric === true) return active ? '1' : '0';
      return `"${line}"=${active ? 'active' : 'inactive'}`;
    });
    return `${answers.join(' ')}\n`;
  }

  #gpioset(args: readonly string[]): string {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        chip: { type: 'string', short: 'c' },
        'active-low': { type: 'boolean', short: 'l' },
        toggle: { type: 'string', short: 't' },
        daemonize: { type: 'boolean', short: 'z' },
      },
    });
    const number = chipNumber(values.chip);
    const found = [...this.#relayChips.values()].find(({ chip }) => chip === number);
    if (found === undefined) throw new Error('stand-in: not a relay chip');
    if (values.toggle !== '0' && values.daemonize !== true) {
      throw new Error('stand-in: gpioset 2 would not return');
    }

    const changes = positionals.map((text) => {
      const [, line, value] = /^([0-7])=(0|1|on|off|active|inactive)$/.exec(text) ?? [];
      if (line === undefined || value === undefined) {
        throw new Error(`gpioset: invalid line value: '${text}'`);
      }
      const active = ['1', 'on', 'active'].includes(value);
      return { line: Number(line), high: active !== (values['active-low'] ?? false) };
    });
    for (const { line, high } of changes) found.lines[line] = high;
    return '';
  }
}

/** A chip is given as `gpiochip2`, `/dev/gpiochip2` or `2`. */
function chipNumber(chip: string | undefined): number {
  const number = /^(?:(?:\/dev\/)?gpiochip)?(\d+)$/.exec(chip ?? '')?.[1];
  if (number === undefined) throw new Error(`stand-in: no chip ${String(chip)}`);
  return Number(number);
}

function noSuchFile(path: string): Error {
  return new Error(`ENOENT: no such file or directory, open '${path}'`);
}

function after(delay: FakeDelay, work: () => void): void {
  if (delay === 0) work();
  else if (delay !== 'never') setTimeout(work, delay);
}
