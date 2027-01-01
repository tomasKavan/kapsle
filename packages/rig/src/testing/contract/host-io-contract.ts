import { describe, expect, it } from 'vitest';

import type { HostIo } from '../../host-io.js';
import type { Name } from '../../name.js';

/** A `HostIo` and the boards behind it. At the start all relays are off. */
export interface HostIoHarness {
  readonly io: HostIo;
  /** What the relay does. */
  relayOn(name: Name): boolean | Promise<boolean>;
  /** Puts a signal on a digital input. */
  setInput(name: Name, lit: boolean): void | Promise<void>;
  /** Puts a voltage on an analog input. */
  setAnalogIn(name: Name, volts: number): void | Promise<void>;
  /** The voltage at an analog output. */
  volts(name: Name): number | Promise<number>;
}

const numbered = (prefix: string, count: number): Name[] =>
  Array.from({ length: count }, (_, i) => `${prefix}.${String(i + 1).padStart(2, '0')}`);

/** The boards of test-rig/01 §1.2 and §1.3. */
const RELAYS = ['MC.01.RO', 'IE.01.RO', 'IE.05.RO'].flatMap((prefix) => numbered(prefix, 8));
const INPUTS = numbered('MC.01.DI', 12);

/** Digits that agree: within 0.05 V, half the tolerance of a wire in `rig.yaml`. */
const DIGITS = 1;

async function relaysOn(h: HostIoHarness): Promise<Name[]> {
  const on: Name[] = [];
  for (const name of RELAYS) if (await h.relayOn(name)) on.push(name);
  return on;
}

/**
 * What every `HostIo` promises (test-rig/02 §2).
 *
 * @param make a new harness for each case
 */
export function hostIoContract(make: () => HostIoHarness | Promise<HostIoHarness>): void {
  describe('HostIo', () => {
    it('[test-rig/02 §2] each relay goes on and off alone', async () => {
      const h = await make();

      for (const name of RELAYS) {
        await h.io.relay(name, true);
        expect(await relaysOn(h)).toEqual([name]);
        await h.io.relay(name, false);
        expect(await relaysOn(h)).toEqual([]);
      }
    });

    it('[test-rig/02 §2] a relay keeps its state while another moves, and when set again', async () => {
      const h = await make();

      await h.io.relay('MC.01.RO.08', true);
      await h.io.relay('MC.01.RO.01', true);
      await h.io.relay('MC.01.RO.08', true);
      await h.io.relay('MC.01.RO.01', false);

      expect(await relaysOn(h)).toEqual(['MC.01.RO.08']);
    });

    it('[test-rig/02 §2] each input is true when it is lit, and no other', async () => {
      const h = await make();

      for (const lit of INPUTS) {
        await h.setInput(lit, true);
        for (const name of INPUTS) expect(await h.io.input(name), name).toBe(name === lit);
        await h.setInput(lit, false);
      }
    });

    it('[test-rig/02 §2] each analog input gives its own volts', async () => {
      const h = await make();
      await h.setAnalogIn('MC.01.AI.01', 2.5);
      await h.setAnalogIn('MC.01.AI.02', 9);

      expect(await h.io.analogIn('MC.01.AI.01')).toBeCloseTo(2.5, DIGITS);
      expect(await h.io.analogIn('MC.01.AI.02')).toBeCloseTo(9, DIGITS);
    });

    it.each([0, 2.5, 10])('[test-rig/02 §2] the analog output gives %s V', async (volts) => {
      const h = await make();

      await h.io.analogOut('MC.01.AO.01', 5);
      await h.io.analogOut('MC.01.AO.01', volts);

      expect(await h.volts('MC.01.AO.01')).toBeCloseTo(volts, DIGITS);
    });

    it.each([-0.1, 10.1, Number.NaN])(
      '[test-rig/02 §2] %s V is out of range: it rejects and the output stays',
      async (volts) => {
        const h = await make();
        await h.io.analogOut('MC.01.AO.01', 5);

        await expect(h.io.analogOut('MC.01.AO.01', volts)).rejects.toThrow();

        expect(await h.volts('MC.01.AO.01')).toBeCloseTo(5, DIGITS);
      },
    );

    it.each<[string, (io: HostIo) => Promise<unknown>]>([
      ['a relay that is not there', (io) => io.relay('MC.01.RO.09', true)],
      ['a relay of a DUT', (io) => io.relay('MC.02.RO.21', true)],
      ['a relay with its contact', (io) => io.relay('MC.01.RO.01.NO', true)],
      ['an input as a relay', (io) => io.relay('MC.01.DI.01', true)],
      ['an input that is not there', (io) => io.input('MC.01.DI.13')],
      ['a relay as an input', (io) => io.input('MC.01.RO.01')],
      ['an analog input that is not there', (io) => io.analogIn('MC.01.AI.03')],
      ['an analog output that is not there', (io) => io.analogOut('MC.01.AO.02', 1)],
    ])('[test-rig/02 §2] %s rejects and moves no relay', async (_, call) => {
      const h = await make();

      await expect(call(h.io)).rejects.toThrow();

      expect(await relaysOn(h)).toEqual([]);
    });
  });
}
