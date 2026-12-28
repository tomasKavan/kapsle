import type { HwDefinitionPlugin } from '@kapsle/hw-definitions';

// The `hw-definition` plugins of 38 §2: the manifest names each by its export.

/** The shipped file of `modbus/unipi/<device>`, relative to the package root. */
function shipped(device: string, label: string): HwDefinitionPlugin {
  return () => ({
    meta: { label: { en: label } },
    file: `./definitions/modbus/unipi/${device}.yaml`,
  });
}

/** `modbus/unipi/brain-s107`: section 1 of a Patron with board code 00. */
export const unipiBrainS107: HwDefinitionPlugin = shipped(
  'brain-s107',
  'Patron 4DI 4DO 1AI 1AO board',
);

/** `modbus/unipi/brain-s207`: section 1 of a Patron with board code 01. */
export const unipiBrainS207: HwDefinitionPlugin = shipped('brain-s207', 'Patron 8DI 8RO board');

/** `modbus/unipi/board-16di14ro`: a section 2 or 3 of a Patron with board code 08. */
export const unipiBoard16Di14Ro: HwDefinitionPlugin = shipped(
  'board-16di14ro',
  'Patron 16DI 14RO board',
);

/** `modbus/unipi/board-4di5ro4ai4ao`: a section 2 or 3 of a Patron with board code 13. */
export const unipiBoard4Di5Ro4Ai4Ao: HwDefinitionPlugin = shipped(
  'board-4di5ro4ai4ao',
  'Patron 4DI 5RO 4AI 4AO board',
);

/** `modbus/unipi/xg18`: the Unipi Extension xG18, 8 temperature inputs. */
export const unipiXg18: HwDefinitionPlugin = shipped('xg18', 'Unipi Extension xG18');

/** `modbus/unipi/iaq-th`: the Unipi IAQ sensor without CO2. */
export const unipiIaqTh: HwDefinitionPlugin = shipped('iaq-th', 'Unipi IAQ sensor');

/** `modbus/unipi/iaq-thc`: the Unipi IAQ sensor with CO2. */
export const unipiIaqThc: HwDefinitionPlugin = shipped('iaq-thc', 'Unipi IAQ sensor with CO2');

/** `modbus/unipi/xs11`: the Extension xS11. */
export const unipiXs11: HwDefinitionPlugin = () => {
  throw new Error('NotImplemented: modbus/unipi/xs11');
};

/** `modbus/unipi/xs51`: the Extension xS51. */
export const unipiXs51: HwDefinitionPlugin = () => {
  throw new Error('NotImplemented: modbus/unipi/xs51');
};
