import type { DutName } from '../dut-name.js';
import type { Name } from '../name.js';

/** How the folder of a digital channel is written: `DI1.01`, `DI1.1`, or there is none. */
export type FakeFolder = 'padded' | 'plain' | 'none';

interface Channel {
  readonly signal: string;
  readonly section: number;
  /** At the terminal: lit, closed, or volts. */
  value: boolean | number;
  /** Of an analog channel that has a mode file. */
  mode: string | undefined;
  folder: FakeFolder;
}

interface File {
  readonly channel: Channel;
  readonly isMode: boolean;
}

/** Channels per section (test-rig/01 §1.2: Patron M527 and Neuron L203). */
const SECTIONS: Readonly<Record<DutName, Readonly<Record<string, readonly number[]>>>> = {
  'MC.02': { DI: [4, 4], DO: [4], RO: [0, 5], AI: [1, 4], AO: [1, 4] },
  'MC.03': { DI: [4, 16, 16], DO: [4], RO: [0, 14, 14], AI: [1], AO: [1] },
};

const isAnalog = (signal: string) => signal === 'AI' || signal === 'AO';
const isInput = (signal: string) => signal === 'DI' || signal === 'AI';

/** The mode file and its value for volts (test-rig/02 §3.1). */
function modeFile(signal: string, section: number): { file: string; volts: string } | undefined {
  if (signal === 'AI') {
    return section === 1
      ? { file: 'mode_voltage_current', volts: '0' }
      : { file: 'mode', volts: '1' };
  }
  return signal === 'AO' && section === 1
    ? { file: 'mode_voltage_current_resistance', volts: '0' }
    : undefined;
}

/** A mode that is not volts. */
function otherMode(signal: string, section: number): string | undefined {
  const mode = modeFile(signal, section);
  if (mode === undefined) return undefined;
  return mode.volts === '0' ? '1' : '0';
}

const measuresVolts = ({ signal, section, mode }: Channel) =>
  mode === modeFile(signal, section)?.volts;

/**
 * The I/O files of a controller (test-rig/02 §3.1). An analog channel with a mode starts in another
 * mode than volts: until the mode is set, an input reads 0 and a written output stays 0.
 */
export class FakeControllerFiles {
  readonly #channels = new Map<Name, Channel>();
  readonly #dut: DutName;
  readonly #sysfs: string;

  constructor(dut: DutName, sysfs: string) {
    this.#dut = dut;
    this.#sysfs = sysfs;
    for (const [signal, counts] of Object.entries(SECTIONS[dut])) {
      for (const [i, count] of counts.entries()) {
        const section = i + 1;
        for (let n = 1; n <= count; n++) {
          this.#channels.set(`${dut}.${signal}.${String(section)}${String(n)}`, {
            signal,
            section,
            value: isAnalog(signal) ? 0 : false,
            mode: otherMode(signal, section),
            folder: 'padded',
          });
        }
      }
    }
  }

  outputs(): ReadonlyMap<Name, boolean | number> {
    return new Map(
      [...this.#channels]
        .filter(([, { signal }]) => !isInput(signal))
        .map(([name, { value }]) => [name, value]),
    );
  }

  /** `false` when there is no such input. */
  setInput(name: Name, value: boolean | number): boolean {
    const channel = this.#channels.get(name);
    if (channel === undefined || !isInput(channel.signal)) return false;
    channel.value = value;
    return true;
  }

  /** `false` when there is no such digital channel. */
  setFolder(name: Name, folder: FakeFolder): boolean {
    const channel = this.#channels.get(name);
    if (channel === undefined || isAnalog(channel.signal)) return false;
    channel.folder = folder;
    return true;
  }

  /** Outputs and modes as after a start. */
  restart(): void {
    for (const channel of this.#channels.values()) {
      const { signal, section } = channel;
      if (!isInput(signal)) channel.value = isAnalog(signal) ? 0 : false;
      channel.mode = otherMode(signal, section);
    }
  }

  exists(path: string): boolean {
    return this.#find(path) !== undefined;
  }

  /** `undefined` when the file is not there or write only. */
  read(path: string): string | undefined {
    const file = this.#find(path);
    if (file === undefined) return undefined;
    const { channel } = file;
    if (file.isMode) return channel.mode;
    if (channel.signal === 'AO') return undefined;
    if (channel.signal !== 'AI') return channel.value === true ? '1' : '0';
    return measuresVolts(channel) ? String(Math.round(Number(channel.value) * 1000)) : '0';
  }

  /** `false` when the file is not there or read only, or refuses the value. */
  write(path: string, text: string): boolean {
    const file = this.#find(path);
    if (file === undefined || !/^\d+$/.test(text)) return false;
    const { channel } = file;
    if (file.isMode) {
      channel.mode = text;
      return true;
    }
    if (isInput(channel.signal)) return false;
    if (channel.signal === 'AO') {
      if (Number(text) > 10_000) return false;
      if (measuresVolts(channel)) channel.value = Number(text) / 1000;
      return true;
    }
    if (text !== '0' && text !== '1') return false;
    channel.value = text === '1';
    return true;
  }

  #find(path: string): File | undefined {
    if (!path.startsWith(`${this.#sysfs}/`)) return undefined;
    const match = /^([A-Z]{2})(\d)\.(\d+)\/(\w+)$/.exec(path.slice(this.#sysfs.length + 1));
    const [, signal = '', section = '', digits = '', file = ''] = match ?? [];
    const number = String(Number(digits));
    const channel = this.#channels.get(`${this.#dut}.${signal}.${section}${number}`);
    if (channel === undefined) return undefined;

    if (!isAnalog(signal)) {
      const written = channel.folder === 'padded' ? number.padStart(2, '0') : number;
      const isThere = channel.folder !== 'none' && digits === written && file === 'value';
      return isThere ? { channel, isMode: false } : undefined;
    }
    if (digits !== number) return undefined;
    if (file === modeFile(signal, channel.section)?.file) return { channel, isMode: true };
    const valueFile = signal === 'AI' ? 'in_voltage_input' : 'out_voltage_input';
    return file === valueFile ? { channel, isMode: false } : undefined;
  }
}
