import { readFile } from 'node:fs/promises';

import { parseRigFile } from '@kapsle/rig';
import { expect } from 'vitest';

import { addressOf } from '../harness/address-of.js';
import { e2e, makeConfig } from '../harness/define.js';

const config = makeConfig({
  id: 'rig-address',
  title: 'the address of a name printed on the rig',
  description: '`at()` of the rig platform, by the table of test-rig/02 §1.1',
});

const EXAMPLE = new URL('../rig/rig.example.yaml', import.meta.url);

/** Every end of a wire or a loop that is not on a board of the host (test-rig/02 §2). */
async function dutEnds(): Promise<readonly string[]> {
  const parsed = parseRigFile(await readFile(EXAMPLE, 'utf8'));
  if (!parsed.ok) throw new Error(parsed.problems.join('\n'));
  const { wires, loops } = parsed.value;
  return [...wires, ...loops]
    .flatMap(({ from, to }) => [from, to])
    .filter((end) => !/^(?:MC\.01|IE\.01|IE\.05)\./.test(end));
}

e2e(config, (test) => {
  test.for([
    ['MC.02.RO.21', 'PLC:2.unipi.ro.01'],
    ['MC.03.DI.216', 'PLC:2.unipi.di.16'],
    ['IE.03.RO.13', 'EXT:3.unipi.ro.13'],
    ['IE.04.1W.07', 'EXT:4.sensor.temp.07'],
    ['IA.01', 'AIR:1'],
  ] as const)('[test-rig/02 §1.1] the row of the table: %s is %s', ([name, address]) => {
    expect(addressOf(name)).toBe(address);
  });

  test.for([
    ['MC.02.DI.14', 'PLC:1.unipi.di.04'],
    ['MC.02.DO.11', 'PLC:1.unipi.do.01'],
    ['MC.03.RO.314', 'PLC:3.unipi.ro.14'],
    ['MC.02.AI.22', 'PLC:2.unipi.ai.02'],
    ['MC.02.AO.11', 'PLC:1.unipi.ao.01'],
    ['IE.02.DI.03', 'EXT:2.unipi.di.03'],
    ['IE.02.RO.05', 'EXT:2.unipi.ro.05'],
    ['IE.02.AI.04', 'EXT:2.unipi.ai.04'],
    ['IE.02.AO.01', 'EXT:2.unipi.ao.01'],
  ] as const)('[test-rig/02 §1.1] the same rule for every signal: %s is %s', ([name, address]) => {
    expect(addressOf(name)).toBe(address);
  });

  test('[test-rig/02 §1.1] every DUT end of rig.example.yaml has an address of its own', async () => {
    const ends = await dutEnds();
    // each DUT is a `kapsle` of its own, so the same address on both is right
    const addresses = ends.map((end) => {
      const dut = end.startsWith('MC.03.') ? 'MC.03' : 'MC.02';
      return `${dut} ${addressOf(end)}`;
    });

    expect(ends.length).toBeGreaterThan(0);
    expect(new Set(addresses).size).toBe(new Set(ends).size);
  });

  test.for([
    ['no name', 'MC.02.RO'],
    ['no name', 'foo'],
    ['no name', ''],
    ['a name of the host', 'MC.01.RO.01'],
    ['a name of the host', 'IE.01.RO.05'],
    ['a name of the host', 'IE.05.RO.01'],
    ['a name the table has no address for', 'MC.02.MB.11'],
    ['a name the table has no address for', 'MC.02.1W.01'],
    ['a name the table has no address for', 'TH.01'],
    ['a name the table has no address for', 'DL.01'],
  ] as const)('[test-rig/02 §1.1] refuses %s, and says which: "%s"', ([, name]) => {
    expect(() => addressOf(name)).toThrow(`'${name}'`);
  });
});
