import { readFileCommand, writeFileCommand } from './dut-commands.js';
import type { EndCommands } from './end-commands.js';
import { nameParts } from './name-parts.js';
import type { Name } from './name.js';
import { parseNumber } from './parse-number.js';

/** The mode file of an analog channel, by signal and section, and its value for volts. */
const VOLTS_MODE: Readonly<Record<string, { readonly file: string; readonly value: number }>> = {
  AI1: { file: 'mode_voltage_current', value: 0 },
  AI2: { file: 'mode', value: 1 },
  AO1: { file: 'mode_voltage_current_resistance', value: 0 },
};

/**
 * The directories an end of MC.02 or MC.03 may have (test-rig/02 §3.1): `DI1.01` or `DI1.1`. With
 * more than one, the one that exists counts.
 *
 * @param sysfs as in `rig.yaml`
 */
export function controllerFolders(sysfs: string, end: Name): readonly string[] {
  const { signal, section, channel } = sectioned(end);
  const folder = (digits: string) => `${sysfs}/${signal}${section}.${digits}`;
  const padded = channel.padStart(2, '0');
  return isAnalog(signal) || padded === channel
    ? [folder(channel)]
    : [folder(padded), folder(channel)];
}

/** The file that holds the value. */
export function controllerValueFile(folder: string, end: Name): string {
  const { signal } = sectioned(end);
  if (!isAnalog(signal)) return `${folder}/value`;
  return `${folder}/${signal === 'AI' ? 'in' : 'out'}_voltage_input`;
}

/** @param folder the one of `controllerFolders` that exists */
export function controllerCommands(folder: string, end: Name): EndCommands {
  const { signal, section } = sectioned(end);
  const file = controllerValueFile(folder, end);
  // The analog files are in mV.
  const scale = isAnalog(signal) ? 1000 : 1;
  const mode = VOLTS_MODE[`${signal}${section}`];
  return {
    ...(mode !== undefined && { setMode: writeFileCommand(`${folder}/${mode.file}`, mode.value) }),
    read: readFileCommand(file),
    write: (value) => writeFileCommand(file, Math.round(value * scale)),
    parse: (stdout) => {
      const value = parseNumber(stdout);
      return value === undefined ? undefined : value / scale;
    },
  };
}

const isAnalog = (signal: string) => signal === 'AI' || signal === 'AO';

/** `214` is section 2, channel 14 (test-rig/01 §1.1). */
function sectioned(end: Name) {
  const { signal = '', number = '' } = nameParts(end);
  return { signal, section: number.slice(0, 1), channel: number.slice(1) };
}
