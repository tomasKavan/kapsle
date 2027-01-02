import { HOST_ANALOG_OUT } from './host-boards.js';
import type { HostIo } from './host-io.js';
import type { HostSystem } from './host-system.js';
import type { Name } from './name.js';
import { nodeHostSystem } from './node-host-system.js';
import { poll } from './poll.js';

const I2C = '/sys/bus/i2c/devices';
const IIO = '/sys/bus/iio/devices';
const PWM = '/sys/class/pwm/pwmchip0';

/** The relay chips at the I²C addresses 0x20, 0x21 and 0x25 (test-rig/02 §2). */
const RELAY_CHIPS = [
  { board: 'MC.01', device: '1-0020' },
  { board: 'IE.01', device: '1-0021' },
  { board: 'IE.05', device: '1-0025' },
];

/** Relay 1 is GP7, relay 8 is GP0 (test-rig/02 §2). */
const RELAY_LINES = [7, 6, 5, 4, 3, 2, 1, 0];

const RELAYS = new Map(
  RELAY_CHIPS.flatMap(({ board, device }) =>
    RELAY_LINES.map((line, i) => [`${board}.RO.0${String(i + 1)}`, { device, line }] as const),
  ),
);

/** The GPIO of MC.01.DI.01 … .12 (test-rig/02 §2). */
const INPUT_PINS = [4, 17, 27, 23, 22, 24, 11, 7, 8, 9, 25, 10];

const INPUTS = new Map(
  INPUT_PINS.map((pin, i) => [`MC.01.DI.${String(i + 1).padStart(2, '0')}`, pin] as const),
);

/** Label of the GPIO chip of a Raspberry Pi 4, as `gpiodetect` prints it. */
const PIN_CHIP = '[pinctrl-bcm2711]';

/** The channel of each analog input, as `scripts/rig/io.sh` has it. */
const ANALOG_INS = new Map([
  ['MC.01.AI.01', 0],
  ['MC.01.AI.02', 1],
]);

/** The MCP3422. Its driver names the IIO device by bus and address, not by chip. */
const ANALOG_CHIP = '1-0068';

/** The voltage divider before the analog chip, from `scripts/rig/io.sh`. */
const DIVIDER = 5.517;

/** 400 Hz (test-rig/02 §2). */
const PWM_PERIOD_NS = 2_500_000;

/** The output at a duty cycle of 100 % (test-rig/02 §2). */
const MAX_VOLTS = 10;

/** Our own choice, not measured: a generous limit for udev to prepare the files after an export. */
const PWM_DEADLINE_MS = 5_000;

/** Between two tries. Not a protocol value: it only limits their number. */
const PWM_POLL_MS = 50;

/** What a `HostIo` is made of. */
export interface HostIoDeps {
  /** Only for tests; the real system by default. */
  readonly system?: HostSystem;
}

/**
 * The I/O of the Unipi 1.1 and both EMO-R8 over the drivers of the kernel (test-rig/02 §2). It
 * moves nothing before the first call, and waits with `setTimeout`. A call that fails rejects with
 * an error that names the part, e.g. `MC.01.RO.03`.
 */
export function createHostIo(deps: HostIoDeps = {}): HostIo {
  return new KernelHostIo(deps.system ?? nodeHostSystem());
}

class KernelHostIo implements HostIo {
  readonly #system: HostSystem;
  /** Resolves when the last call is over, failed or not. */
  #idle: Promise<unknown> = Promise.resolve();

  constructor(system: HostSystem) {
    this.#system = system;
  }

  relay(name: Name, on: boolean): Promise<void> {
    return this.#call(name, async () => {
      const { device, line } = partOf(RELAYS, name);
      const entries = await this.#system.list(`${I2C}/${device}`);
      const chip = entries.find((entry) => /^gpiochip\d+$/.test(entry));
      if (chip === undefined) throw new Error(`the relay chip ${device} does not answer`);
      // without -t0 gpioset 2 does not return
      await this.#system.run('gpioset', ['-c', chip, '-t0', `${String(line)}=${on ? '1' : '0'}`]);
    });
  }

  input(name: Name): Promise<boolean> {
    return this.#call(name, async () => {
      const pin = partOf(INPUTS, name);
      const chips = (await this.#system.run('gpiodetect', [])).split('\n');
      const chip = chips.find((line) => line.includes(PIN_CHIP))?.split(' ')[0];
      if (chip === undefined) throw new Error(`no GPIO chip ${PIN_CHIP}`);
      // the optocoupler pulls the pin low, so a lit input is active
      const options = ['-c', chip, '--bias=pull-up', '--active-low', '--numeric'];
      return parseLevel(await this.#system.run('gpioget', [...options, String(pin)]));
    });
  }

  analogIn(name: Name): Promise<number> {
    return this.#call(name, async () => {
      const channel = partOf(ANALOG_INS, name);
      const files = `${await this.#analogChip()}/in_voltage${String(channel)}`;
      const raw = parseNumber(await this.#system.readFile(`${files}_raw`));
      const scale = parseNumber(await this.#system.readFile(`${files}_scale`));
      return raw * scale * DIVIDER;
    });
  }

  analogOut(name: Name, volts: number): Promise<void> {
    return this.#call(name, async () => {
      if (name !== HOST_ANALOG_OUT) throw unknownPart();
      if (!(volts >= 0 && volts <= MAX_VOLTS)) {
        throw new Error(`${String(volts)} V is not 0–${String(MAX_VOLTS)} V`);
      }
      const exported = (await this.#system.list(PWM)).includes('pwm0');
      if (!exported) await this.#system.writeFile(`${PWM}/export`, '0');
      await this.#setPwm(Math.round((volts / MAX_VOLTS) * PWM_PERIOD_NS));
    });
  }

  /** The folder of the MCP3422. */
  async #analogChip(): Promise<string> {
    for (const entry of await this.#system.list(IIO)) {
      if (!entry.startsWith('iio:device')) continue;
      const device = `${IIO}/${entry}`;
      if ((await this.#system.readFile(`${device}/name`)).trim() === ANALOG_CHIP) return device;
    }
    throw new Error(`no analog chip ${ANALOG_CHIP}`);
  }

  /** Tries all files again until each is there and may be written: udev prepares them one by one. */
  async #setPwm(dutyCycle: number): Promise<void> {
    let reason = '';
    const isSet = await poll(performance.now() + PWM_DEADLINE_MS, PWM_POLL_MS, async () => {
      try {
        // the period first: the kernel refuses a duty cycle above it
        await this.#system.writeFile(`${PWM}/pwm0/period`, String(PWM_PERIOD_NS));
        await this.#system.writeFile(`${PWM}/pwm0/duty_cycle`, String(dutyCycle));
        await this.#system.writeFile(`${PWM}/pwm0/enable`, '1');
        return true;
      } catch (error) {
        reason = messageOf(error);
        return false;
      }
    });
    if (!isSet) {
      throw new Error(`the PWM was not set within ${String(PWM_DEADLINE_MS)} ms: ${reason}`);
    }
  }

  /** One call after the other, since `gpioget` takes its line alone. An error gets the name. */
  #call<T>(name: Name, work: () => Promise<T>): Promise<T> {
    const call = this.#idle.then(work).catch((error: unknown) => {
      throw new Error(`${name}: ${messageOf(error)}`, { cause: error });
    });
    this.#idle = Promise.allSettled([call]);
    return call;
  }
}

function partOf<T>(parts: ReadonlyMap<Name, T>, name: Name): T {
  const part = parts.get(name);
  if (part === undefined) throw unknownPart();
  return part;
}

function unknownPart(): Error {
  return new Error('the host has no such part of this kind');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseLevel(text: string): boolean {
  const level = text.trim();
  if (level !== '0' && level !== '1') throw new Error(`no level: ${JSON.stringify(text)}`);
  return level === '1';
}

function parseNumber(text: string): number {
  const number = text.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(number)) throw new Error(`no number: ${JSON.stringify(text)}`);
  return Number(number);
}
