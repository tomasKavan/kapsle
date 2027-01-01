import type { DutName } from './dut-name.js';
import { nameParts } from './name-parts.js';
import type { Name } from './name.js';
import type { RigFile } from './rig-file.js';

/** The DUT a name belongs to, itself or by one of its `parts`; `undefined` for any other name. */
export function dutOf(duts: RigFile['duts'], name: Name): DutName | undefined {
  const { component } = nameParts(name);
  return (['MC.02', 'MC.03'] as const).find(
    (dut) => dut === component || duts[dut].parts.includes(component),
  );
}
