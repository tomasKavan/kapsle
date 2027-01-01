import { readFileSync } from 'node:fs';
import { z } from 'zod';

import { modbusAddress } from './modbus-address.js';
import type { MapItem, Space, UnitMap } from './unit-map.js';

/** Which unit to build: `map` as in simulator/03 §1, e.g. `patron/Patron_M527` or `neuron/Neuron_L533`. */
export interface MapRef {
  readonly map: string;
  /** Default 1. */
  readonly section?: number;
}

/** The repository's copy of the vendor maps: the same path from `src/` and from `dist/`. */
const VENDOR_MAPS = new URL('../../../docs/dev/modbus-reg-map/', import.meta.url);

const count = z.string().regex(/^\d+$/).transform(Number);
const address = count.transform(modbusAddress);
// Empty on reserved rows, e.g. coil 1001 of the xG18.
const access = z.enum(['', 'R', 'W', 'RW']);

const coilRow = z.object({ address, 'R/W': access, Content: z.string().min(1) });

const registerRow = coilRow.extend({
  'Register Count': count,
  'Data Type': z.enum(['Word', 'MixedBits', 'DWord', 'Real']),
  'Start Bit Nr.': z.union([z.literal(''), count.pipe(z.number().max(15))]),
});

const KINDS = { Word: 'word', MixedBits: 'word', DWord: 'dword', Real: 'real' } as const;

const RESERVED = 'Reserved - Do Not Use';

function coilItem(cells: unknown): MapItem {
  const row = coilRow.parse(cells);
  if (row.Content === RESERVED) {
    return { kind: 'reserved', space: 'coil', address: row.address, count: 1 };
  }
  const writable = row['R/W'].includes('W');
  return { kind: 'coil', name: row.Content, address: row.address, writable };
}

function registerItem(space: Exclude<Space, 'coil'>, cells: unknown): MapItem {
  const row = registerRow.parse(cells);
  const { Content: name, address } = row;
  if (name === RESERVED) return { kind: 'reserved', space, address, count: row['Register Count'] };

  const writable = row['R/W'].includes('W');
  const bit = row['Start Bit Nr.'];
  if (bit !== '') return { kind: 'bit', name, space, address, bit, writable };
  return { kind: KINDS[row['Data Type']], name, space, address, writable };
}

/** The rows of one CSV file. The vendor files quote nothing, so no cell holds a comma. */
function readItems(file: URL, space: Space): MapItem[] {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const [header = '', ...lines] = text.split(/\r?\n/).filter((line) => line !== '');
  const columns = header.split(',');

  return lines.map((line) => {
    const cells = line.split(',');
    // The second column is the unit's own, `Via Unit 1`, `2`, `3` or `N` (simulator/03 §1).
    const named = columns.map((column, index) => [column, cells[index]] as const);
    const row = Object.fromEntries([...named, ['address', cells[1]] as const]);
    return space === 'coil' ? coilItem(row) : registerItem(space, row);
  });
}

/** The files of one section, coils first (simulator/03 §1). */
function filesOf({ map, section = 1 }: MapRef): readonly (readonly [Space, string])[] {
  const [family, model = ''] = map.split('/');
  const file = (kind: string, suffix = ''): string => `${map}/${model}-${kind}${suffix}.csv`;
  const numbered = (part: string): readonly (readonly [Space, string])[] => [
    ['coil', file('Coils', `-${part}-${String(section)}`)],
    ['holding', file('Registers', `-${part}-${String(section)}`)],
  ];

  if (family === 'patron') return numbered('section');
  if (family === 'neuron') throw new Error('NotImplemented: the maps of the Neuron');
  if (family === 'extensions') return numbered('group');
  if (family === 'accessories' && section === 1) {
    return [
      ['input', file('InputRegisters')],
      ['holding', file('Registers')],
    ];
  }
  throw new Error(`no such map: ${map}, section ${String(section)}`);
}

/**
 * Reads the CSV files of one section of a vendor map. Throws when there is no such map or section.
 *
 * @param mapsDir a directory laid out as `docs/dev/modbus-reg-map`, which is the default
 */
export function loadMap(ref: MapRef, mapsDir: URL = VENDOR_MAPS): UnitMap {
  const items = filesOf(ref).flatMap(([space, path]) => readItems(new URL(path, mapsDir), space));
  return Object.freeze({ items: Object.freeze(items.map((item) => Object.freeze(item))) });
}
