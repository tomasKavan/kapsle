import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createHostIo } from './create-host-io.js';
import type { HostIo } from './host-io.js';
import type { Name } from './name.js';
import { hostIoContract } from './testing/contract/index.js';
import {
  FakeHostSystem,
  type FakeHostSystemOptions,
  type FakeSystemCall,
} from './testing/fake-host-system.js';

/** I²C addresses of the relay chips (test-rig/02 §2). */
const RELAY_CHIPS = [
  { board: 'MC.01', address: 0x20 },
  { board: 'IE.01', address: 0x21 },
  { board: 'IE.05', address: 0x25 },
] as const;

/** Relay 1 is GP7, relay 8 is GP0 (test-rig/02 §2). Open until #353. */
const RELAY_PINS = [7, 6, 5, 4, 3, 2, 1, 0];

/** GPIO of MC.01.DI.01 … .12 (test-rig/02 §2). */
const INPUT_PINS = [4, 17, 27, 23, 22, 24, 11, 7, 8, 9, 25, 10];

/** Channels of the analog chip. The order is open until #353. */
const ANALOG_CHANNELS = { 'MC.01.AI.01': 0, 'MC.01.AI.02': 1 } as const;

/** The voltage divider before the analog chip, from `scripts/rig/io.sh`. */
const DIVIDER = 5.517;

/** 400 Hz in ns (test-rig/02 §2). */
const PERIOD = 2_500_000;

/** Longer than every wait of a call. */
const LONG = 60_000;

const AO: Name = 'MC.01.AO.01';
const inputName = (i: number): Name => `MC.01.DI.${String(i + 1).padStart(2, '0')}`;
const relayName = (board: string, i: number): Name => `${board}.RO.0${String(i + 1)}`;

function setup(options?: FakeHostSystemOptions) {
  const system = new FakeHostSystem(options);
  return { system, io: createHostIo({ system }) };
}

/** Lets the time run until the call is over. A call that hangs is an error. */
async function done<T>(call: Promise<T>): Promise<T> {
  const hangs = new Promise<never>((_, reject) => {
    setTimeout(() => {
      reject(new Error(`the call still waits after ${String(LONG)} ms`));
    }, LONG);
  });
  const [outcome] = await Promise.all([
    Promise.race([call, hangs]),
    vi.advanceTimersByTimeAsync(LONG),
  ]);
  return outcome;
}

/** The message a call rejects with. */
async function failure(call: Promise<unknown>): Promise<string> {
  const outcome = await done(
    call.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    ),
  );
  if (!('error' in outcome)) throw new Error(`it gave ${String(outcome.value)}, not an error`);
  expect(outcome.error).toBeInstanceOf(Error);
  return outcome.error instanceof Error ? outcome.error.message : '';
}

/** GP0 … GP7 of each chip, with only these pins high. */
const lines = (...high: number[]) => Array.from({ length: 8 }, (_, pin) => high.includes(pin));

const exportsOf = (system: FakeHostSystem) =>
  system.calls.filter((call) => call.op === 'writeFile' && call.path.endsWith('/export'));

const changesOf = (system: FakeHostSystem) =>
  system.calls.filter((call) => call.op === 'writeFile' || call.op === 'run');

// basics/03 §1.1.7: the suite of the fake, over the real HostIo
hostIoContract(() => {
  const { system, io } = setup();
  return {
    io,
    relayOn: (name) => {
      const chip = RELAY_CHIPS.find(({ board }) => name.startsWith(`${board}.`));
      const pin = RELAY_PINS[Number(name.slice(-2)) - 1];
      if (chip === undefined || pin === undefined) throw new Error(`no relay ${name}`);
      return system.relayLines(chip.address)[pin] === true;
    },
    setInput: (name, lit) => {
      const pin = INPUT_PINS[Number(name.slice(-2)) - 1];
      if (pin === undefined) throw new Error(`no input ${name}`);
      system.setLow(pin, lit);
    },
    setAnalogIn: (name, volts) => {
      const channel = name === 'MC.01.AI.01' ? 0 : 1;
      system.setAnalog(channel, Math.round(volts / DIVIDER / 0.001));
    },
    volts: () => {
      const pwm = system.pwm;
      return pwm?.enabled === true ? (pwm.dutyCycle / pwm.period) * 10 : 0;
    },
  };
});

describe('createHostIo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('relays', () => {
    it.each(RELAY_CHIPS)(
      '[test-rig/02 §2] relay 1–8 of $board move GP7 … GP0 of its own chip and no other line',
      async ({ board, address }) => {
        const { system, io } = setup();
        const others = RELAY_CHIPS.filter((chip) => chip.address !== address);

        for (const [i, pin] of RELAY_PINS.entries()) {
          await done(io.relay(relayName(board, i), true));
          expect(system.relayLines(address), relayName(board, i)).toEqual(lines(pin));
          for (const other of others) expect(system.relayLines(other.address)).toEqual(lines());

          await done(io.relay(relayName(board, i), false));
          expect(system.relayLines(address), relayName(board, i)).toEqual(lines());
        }
      },
    );

    it.each<Record<number, number>>([
      { 0x20: 1, 0x21: 2, 0x25: 3 },
      { 0x20: 12, 0x21: 1, 0x25: 2 },
    ])(
      '[test-rig/02 §2] a relay chip is found by its address, whatever its number is: %o',
      async (relayChips) => {
        const { system, io } = setup({ relayChips });

        await done(io.relay('MC.01.RO.01', true));
        await done(io.relay('IE.01.RO.02', true));
        await done(io.relay('IE.05.RO.03', true));

        expect(system.relayLines(0x20)).toEqual(lines(7));
        expect(system.relayLines(0x21)).toEqual(lines(6));
        expect(system.relayLines(0x25)).toEqual(lines(5));
      },
    );

    it.each(RELAY_CHIPS)(
      '[test-rig/02 §2] the chip of $board is missing: the error names the relay, the other chips work',
      async ({ board, address }) => {
        const others = RELAY_CHIPS.filter((chip) => chip.address !== address);
        const relayChips = Object.fromEntries(others.map((chip, i) => [chip.address, i + 2]));
        const { system, io } = setup({ relayChips });

        expect(await failure(io.relay(`${board}.RO.03`, true))).toContain(`${board}.RO.03`);

        for (const other of others) {
          await done(io.relay(`${other.board}.RO.03`, true));
          expect(system.relayLines(other.address)).toEqual(lines(5));
        }
      },
    );
  });

  describe('digital inputs', () => {
    it.each(INPUT_PINS.map((pin, i) => ({ name: inputName(i), pin })))(
      '[test-rig/02 §2] $name reads GPIO $pin and no other',
      async ({ name, pin }) => {
        const { system, io } = setup();

        system.setLow(pin, true);
        expect(await done(io.input(name))).toBe(true);

        for (const other of INPUT_PINS) system.setLow(other, other !== pin);
        expect(await done(io.input(name))).toBe(false);
      },
    );

    // without the pull-up the fake reads every pin as low, so a dark input would be true
    it('[test-rig/02 §2] the pull-up is on: a dark input is false, a lit one is true', async () => {
      const { system, io } = setup();

      expect(await done(io.input('MC.01.DI.01'))).toBe(false);
      system.setLow(4, true);
      expect(await done(io.input('MC.01.DI.01'))).toBe(true);
      system.setLow(4, false);
      expect(await done(io.input('MC.01.DI.01'))).toBe(false);
    });

    it('[test-rig/02 §2] the GPIO chip of the Pi is found by its label, not by its number', async () => {
      const { system, io } = setup({ relayChips: { 0x20: 0, 0x21: 1, 0x25: 2 }, pinChip: 11 });
      system.setLow(17, true);

      expect(await done(io.input('MC.01.DI.02'))).toBe(true);
      expect(await done(io.input('MC.01.DI.03'))).toBe(false);
    });
  });

  describe('analog inputs', () => {
    it('[test-rig/02 §2] each analog input gives raw × scale × divider of its own channel', async () => {
      const { system, io } = setup();
      system.setAnalog(ANALOG_CHANNELS['MC.01.AI.01'], 1000, 0.001);
      system.setAnalog(ANALOG_CHANNELS['MC.01.AI.02'], 24_000, 0.000_015_625);

      expect(await done(io.analogIn('MC.01.AI.01'))).toBeCloseTo(1 * DIVIDER, 6);
      expect(await done(io.analogIn('MC.01.AI.02'))).toBeCloseTo(0.375 * DIVIDER, 6);
    });

    it('[test-rig/02 §2] a reading just below zero is a value, not an error', async () => {
      const { system, io } = setup();
      system.setAnalog(ANALOG_CHANNELS['MC.01.AI.01'], -2, 0.001);

      expect(await done(io.analogIn('MC.01.AI.01'))).toBeCloseTo(0, 1);
    });

    it.each([0, 3, 10])(
      '[test-rig/02 §2] the analog chip is found by its name among other devices, as device %i',
      async (analogChip) => {
        const { system, io } = setup({ analogChip });
        system.setAnalog(ANALOG_CHANNELS['MC.01.AI.01'], 1000, 0.001);

        expect(await done(io.analogIn('MC.01.AI.01'))).toBeCloseTo(DIVIDER, 6);
      },
    );
  });

  describe('analog output', () => {
    it.each([
      { volts: 0, dutyCycle: 0 },
      { volts: 2.5, dutyCycle: PERIOD / 4 },
      { volts: 5, dutyCycle: PERIOD / 2 },
      { volts: 10, dutyCycle: PERIOD },
    ])(
      '[test-rig/02 §2] $volts V is a duty cycle of $dutyCycle ns at 400 Hz, output on',
      async ({ volts, dutyCycle }) => {
        const { system, io } = setup();

        await done(io.analogOut(AO, 7.5));
        await done(io.analogOut(AO, volts));

        expect(system.pwm).toEqual({ period: PERIOD, dutyCycle, enabled: true });
      },
    );

    it('[test-rig/02 §2] volts that give no whole ns are rounded to a duty cycle the kernel takes', async () => {
      const { system, io } = setup();

      await done(io.analogOut(AO, 1.234_567_89));

      const off = Math.abs((system.pwm?.dutyCycle ?? 0) - 0.123_456_789 * PERIOD);
      expect(off).toBeLessThanOrEqual(1);
    });

    it('[test-rig/02 §2] a PWM channel that is not exported is exported, once', async () => {
      const { system, io } = setup({ pwm: 'not-exported' });

      await done(io.analogOut(AO, 5));
      await done(io.analogOut(AO, 6));

      expect(exportsOf(system)).toHaveLength(1);
      expect(system.pwm?.dutyCycle).toBe(0.6 * PERIOD);
    });

    it('[test-rig/02 §2] a PWM channel that is there is not exported again', async () => {
      const { system, io } = setup({ pwm: 'exported' });

      await done(io.analogOut(AO, 5));

      expect(exportsOf(system)).toEqual([]);
      expect(system.pwm).toEqual({ period: PERIOD, dutyCycle: PERIOD / 2, enabled: true });
    });

    it.each<[string, FakeHostSystemOptions]>([
      ['appears', { pwmAppears: 300 }],
      ['becomes writable', { pwmWritable: 300 }],
      ['appears, then becomes writable,', { pwmAppears: 300, pwmWritable: 300 }],
    ])(
      '[test-rig/02 §2] the PWM channel %s a moment after the export: the call waits',
      async (_, options) => {
        const { system, io } = setup(options);

        await done(io.analogOut(AO, 5));

        expect(system.pwm).toEqual({ period: PERIOD, dutyCycle: PERIOD / 2, enabled: true });
      },
    );

    it.each<[string, FakeHostSystemOptions]>([
      ['appears', { pwmAppears: 'never' }],
      ['becomes writable', { pwmWritable: 'never' }],
    ])(
      '[test-rig/02 §2] the PWM channel never %s: it rejects, names the output and does not hang',
      async (_, options) => {
        const { io } = setup(options);

        expect(await failure(io.analogOut(AO, 5))).toContain(AO);
      },
    );

    it.each([-0.001, 10.001, Number.NaN, Number.POSITIVE_INFINITY])(
      '[test-rig/02 §2] %s V is refused: the error names the output, no file is written',
      async (volts) => {
        const { system, io } = setup();

        expect(await failure(io.analogOut(AO, volts))).toContain(AO);

        expect(changesOf(system)).toEqual([]);
      },
    );
  });

  describe('failures', () => {
    it.each<[Name, (io: HostIo, name: Name) => Promise<unknown>]>([
      ['MC.01.RO.00', (io, name) => io.relay(name, true)],
      ['MC.01.RO.09', (io, name) => io.relay(name, true)],
      ['IE.02.RO.01', (io, name) => io.relay(name, true)],
      ['MC.01.RO.01.NO', (io, name) => io.relay(name, true)],
      ['MC.01.DI.00', (io, name) => io.input(name)],
      ['MC.01.DI.13', (io, name) => io.input(name)],
      ['MC.01.AI.03', (io, name) => io.analogIn(name)],
      ['MC.01.AO.02', (io, name) => io.analogOut(name, 1)],
    ])(
      '[test-rig/02 §2] the unknown name %s is in the error; no command runs, no file is written',
      async (name, call) => {
        const { system, io } = setup();

        expect(await failure(call(io, name))).toContain(name);

        expect(changesOf(system)).toEqual([]);
      },
    );

    it.each<[string, Name, FakeHostSystemOptions, (io: HostIo, name: Name) => Promise<unknown>]>([
      ['GPIO chip', 'MC.01.DI.05', { pinChip: 'missing' }, (io, name) => io.input(name)],
      ['analog chip', 'MC.01.AI.02', { analogChip: 'missing' }, (io, name) => io.analogIn(name)],
      ['PWM', AO, { pwm: 'missing' }, (io, name) => io.analogOut(name, 5)],
    ])('[test-rig/02 §2] the %s is missing: the error names %s', async (_, name, options, call) => {
      const { io } = setup(options);

      expect(await failure(call(io, name))).toContain(name);
    });

    it.each<[string, Name, (io: HostIo, name: Name) => Promise<unknown>]>([
      ['gpioset: Device or resource busy', 'IE.05.RO.02', (io, name) => io.relay(name, true)],
      ['spawn gpioset ENOENT', 'IE.05.RO.02', (io, name) => io.relay(name, true)],
      ['gpioget: Device or resource busy', 'MC.01.DI.07', (io, name) => io.input(name)],
      ['spawn gpioget ENOENT', 'MC.01.DI.07', (io, name) => io.input(name)],
    ])(
      '[test-rig/02 §2] a command fails with "%s": the error names %s and holds the message',
      async (message, name, call) => {
        const { system, io } = setup();
        system.fail((made) => made.op === 'run', message);

        const error = await failure(call(io, name));

        expect(error).toContain(name);
        expect(error).toContain(message);
      },
    );

    it('[test-rig/02 §2] a file that cannot be read or written: the error names the part', async () => {
      const { system, io } = setup();
      const isOf = (text: string) => (call: FakeSystemCall) =>
        call.op !== 'run' && call.path.includes(text);
      system.fail(isOf('in_voltage'), 'EIO: i/o error, read');
      system.fail(isOf('duty_cycle'), 'EIO: i/o error, write');

      expect(await failure(io.analogIn('MC.01.AI.02'))).toContain('MC.01.AI.02');
      expect(await failure(io.analogOut(AO, 5))).toContain(AO);
    });

    it.each(['', '\n', 'nonsense\n', '"4"=unknown\n'])(
      '[test-rig/02 §2] gpioget answers %j, no level: it rejects and names the input',
      async (text) => {
        const { system, io } = setup();
        system.answer((call) => call.op === 'run' && call.command === 'gpioget', text);

        expect(await failure(io.input('MC.01.DI.01'))).toContain('MC.01.DI.01');
      },
    );

    it.each([
      ['_raw', ''],
      ['_raw', '\n'],
      ['_raw', 'nonsense\n'],
      ['_scale', ''],
      ['_scale', 'nonsense\n'],
    ])(
      '[test-rig/02 §2] the file in_voltage0%s holds %j, no number: it rejects and names the input',
      async (suffix, text) => {
        const { system, io } = setup();
        system.setAnalog(0, 1000);
        system.answer((call) => call.op === 'readFile' && call.path.endsWith(suffix), text);

        expect(await failure(io.analogIn('MC.01.AI.01'))).toContain('MC.01.AI.01');
      },
    );
  });
});
