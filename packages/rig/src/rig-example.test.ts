import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseRigFile } from './parse-rig-file.js';
import type { RigFile } from './rig-file.js';

const EXAMPLE = new URL('../../../tests/e2e/rig/rig.example.yaml', import.meta.url);

function example(): RigFile {
  const parsed = parseRigFile(readFileSync(EXAMPLE, 'utf8'));
  if (!parsed.ok) throw new Error(`refused: ${parsed.problems.join('\n')}`);
  return parsed.value;
}

const text = ({ from, to }: { readonly from: string; readonly to: string }) => `${from} → ${to}`;

/** The tables of test-rig/01 §2.3. */
const DRIVEN = [
  'MC.01.RO.01.NO → MC.02.DI.12',
  'MC.01.RO.01.NC → MC.03.DI.12',
  'MC.01.RO.02.NO → MC.02.DI.14',
  'MC.01.RO.02.NC → MC.03.DI.14',
  'IE.01.RO.05.NO → MC.02.DI.21',
  'IE.01.RO.05.NC → MC.03.DI.21',
  'IE.01.RO.06.NO → MC.02.DI.23',
  'IE.01.RO.06.NC → MC.03.DI.23',
  'IE.01.RO.07.NO → IE.03.DI.01',
  'IE.01.RO.07.NC → MC.03.DI.216',
  'IE.01.RO.08.NO → IE.03.DI.02',
  'IE.01.RO.08.NC → MC.03.DI.316',
  'IE.01.RO.03.NO → IE.02.DI.03',
  'IE.01.RO.04.NO → IE.02.DI.04',
];
const WATCHED = [
  'MC.02.RO.21 → MC.01.DI.01',
  'MC.03.RO.21 → MC.01.DI.01',
  'MC.02.RO.22 → MC.01.DI.02',
  'MC.03.RO.22 → MC.01.DI.02',
  'MC.02.RO.23 → MC.01.DI.03',
  'MC.03.RO.23 → MC.01.DI.03',
  'IE.02.RO.01 → MC.01.DI.04',
  'MC.03.RO.214 → MC.01.DI.04',
  'IE.02.RO.05 → MC.01.DI.05',
  'MC.03.RO.32 → MC.01.DI.05',
  'IE.03.RO.05 → MC.01.DI.06',
  'MC.03.RO.38 → MC.01.DI.06',
  'IE.03.RO.13 → MC.01.DI.07',
  'MC.03.RO.313 → MC.01.DI.07',
];
const INVERTED = [
  'MC.02.DO.11 → MC.01.DI.08',
  'MC.02.DO.12 → MC.01.DI.09',
  'MC.03.DO.11 → MC.01.DI.10',
];
const ANALOG = [
  'MC.01.AO.01 → MC.02.AI.11',
  'MC.01.AO.01 → MC.02.AI.21',
  'MC.02.AO.11 → MC.01.AI.01',
  'IE.02.AO.01 → MC.01.AI.02',
];
const DIGITAL_LOOPS = [
  'MC.02.RO.24 → MC.02.DI.22',
  'MC.02.RO.25 → MC.02.DI.24',
  'IE.02.RO.02 → IE.02.DI.01',
  'IE.02.RO.04 → IE.02.DI.02',
  'IE.03.RO.01 → IE.03.DI.12',
  'IE.03.RO.08 → IE.03.DI.09',
  'IE.03.RO.09 → IE.03.DI.05',
  'MC.03.RO.27 → MC.03.DI.38',
  'MC.03.RO.28 → MC.03.DI.39',
  'MC.03.RO.31 → MC.03.DI.29',
  'MC.03.RO.314 → MC.03.DI.28',
];
const ANALOG_LOOPS = [
  'MC.02.AO.21 → MC.02.AI.22',
  'MC.02.AO.24 → MC.02.AI.23',
  'IE.02.AO.02 → IE.02.AI.01',
  'IE.02.AO.03 → IE.02.AI.04',
  'MC.03.AO.11 → MC.03.AI.11',
];

describe('rig.example.yaml', () => {
  it('[test-rig/01 §2.3] holds exactly the wires of the tables', () => {
    const wires = example().wires.map(text);

    expect(wires.toSorted()).toEqual([...DRIVEN, ...WATCHED, ...INVERTED, ...ANALOG].toSorted());
  });

  it('[test-rig/01 §2.3] inverts exactly the digital outputs', () => {
    const inverted = example().wires.filter((wire) => wire.invert);

    expect(inverted.map(text).toSorted()).toEqual(INVERTED);
  });

  it('[test-rig/01 §2.3] holds exactly the self-loops of the table', () => {
    const loops = example().loops.map(text);

    expect(loops.toSorted()).toEqual([...DIGITAL_LOOPS, ...ANALOG_LOOPS].toSorted());
  });

  it('[test-rig/01 §2.2] holds exactly the cuts and the DALI contacts', () => {
    const { cuts, dali } = example();

    expect(cuts).toEqual({
      'MC.02': 'MC.01.RO.08.NC',
      'MC.03': 'MC.01.RO.07.NC',
      'IE.02': 'MC.01.RO.06.NC',
      'IE.03': 'IE.01.RO.01.NC',
      'PS.04': 'MC.01.RO.05.NC',
      'TH.02': 'MC.01.RO.03.NC',
    });
    expect(dali).toEqual({ 'DL.01': 'MC.01.RO.04.NC', 'DL.04': 'MC.01.RO.04.NO' });
  });

  it('[test-rig/02 §1] has placeholder addresses only', () => {
    const { duts } = example();

    // 192.0.2.0/24 is reserved for documentation (RFC 5737).
    expect([duts['MC.02'].host, duts['MC.03'].host]).toEqual([
      expect.stringMatching(/^192\.0\.2\.\d+$/),
      expect.stringMatching(/^192\.0\.2\.\d+$/),
    ]);
  });

  it('[test-rig/02 §1] IE.02 and IE.03 are switched off together with MC.02', () => {
    const { duts } = example();

    expect(duts['MC.02'].parts.toSorted()).toEqual(['IE.02', 'IE.03']);
    expect(duts['MC.03'].parts).toEqual([]);
  });
});
