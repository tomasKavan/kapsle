import type { HwDefinitionPlugin } from '@kapsle/hw-definitions';

// The `hw-definition` plugins of 38 §2: the manifest names each by its export.

/** `modbus/unipi/brain-s107`: section 1 of a Patron with board code 00. */
export const unipiBrainS107: HwDefinitionPlugin = () => {
  throw new Error('NotImplemented: modbus/unipi/brain-s107');
};

/** `modbus/unipi/brain-s207`: section 1 of a Patron with board code 01. */
export const unipiBrainS207: HwDefinitionPlugin = () => {
  throw new Error('NotImplemented: modbus/unipi/brain-s207');
};
