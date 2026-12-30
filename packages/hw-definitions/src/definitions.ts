import type { HwDefinitionPlugin } from './hw-definition-plugin.js';

// The `hw-definition` plugins of 38 §2: the manifest names each by its export.

/** The shipped file of `onewire/<vendor>/<device>`, relative to the package root. */
function shipped(chip: string, label: string): HwDefinitionPlugin {
  return () => ({ meta: { label: { en: label } }, file: `./definitions/onewire/${chip}.yaml` });
}

/** `onewire/dallas/ds18b20`: a thermometer. */
export const dallasDs18b20: HwDefinitionPlugin = shipped(
  'dallas/ds18b20',
  'Dallas DS18B20 digital thermometer',
);

/** `onewire/maxim/ds2438`: temperature, voltages and, depending on its wiring, humidity. */
export const maximDs2438: HwDefinitionPlugin = shipped(
  'maxim/ds2438',
  'Maxim DS2438 multi-value sensor',
);
