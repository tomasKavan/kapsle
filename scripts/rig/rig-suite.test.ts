// Which files a rig run starts on which DUT: test-rig/03 §2 and the table of test-rig/02 §4.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { planRigRun, type DutPlan } from './rig-suite.ts';

const RIG01 = 'rig01-install.test.ts';
const RIG02 = 'rig02-di.test.ts';
const RIG03 = 'rig03-ro-do.test.ts';
const RIG04 = 'rig04-analog.test.ts';
const RIG05 = 'rig05-extensions.test.ts';
const RIG06 = 'rig06-extension-lost.test.ts';
const RIG10 = 'rig10-power-cut.test.ts';
const RIG11 = 'rig11-first-setup.test.ts';
const SOAK = 'soak.test.ts';

const ALL = [RIG01, RIG02, RIG03, RIG04, RIG05, RIG06, RIG10, RIG11];
const OF_MC03 = [RIG01, RIG02, RIG03, RIG04, RIG10];
/** As a directory may list them: in no order, with files that are no tests. */
const FILES = [
  RIG10,
  SOAK,
  RIG03,
  'rig.example.yaml',
  RIG01,
  RIG11,
  'baseline.json',
  RIG06,
  RIG02,
  'vitest.config.ts',
  RIG05,
  RIG04,
];

function planOf(suite: string, dut = '', files: readonly string[] = FILES): readonly DutPlan[] {
  const result = planRigRun({ suite, dut, files });
  assert.ok(result.ok, result.ok ? '' : result.message);
  return result.plan;
}

function refusalOf(suite: string, dut = '', files: readonly string[] = FILES): string {
  const result = planRigRun({ suite, dut, files });
  assert.ok(!result.ok, 'the run was accepted');
  return result.message;
}

describe('the suite `full`', () => {
  test('[test-rig/03 §2] MC.02 runs every rig file in the order of the name, without soak', () => {
    assert.deepEqual(planOf('full', 'MC.02'), [{ dut: 'MC.02', files: ALL }]);
  });

  test('[test-rig/02 §4] MC.03 runs only rig01 to rig04 and rig10', () => {
    assert.deepEqual(planOf('full', 'MC.03'), [{ dut: 'MC.03', files: OF_MC03 }]);
  });

  test('[test-rig/03 §2] without a dut, MC.02 runs its files and then MC.03 its own', () => {
    assert.deepEqual(planOf('full'), [
      { dut: 'MC.02', files: ALL },
      { dut: 'MC.03', files: OF_MC03 },
    ]);
  });
});

describe('a suite of file names', () => {
  test('[test-rig/03 §2] with dut=MC.02 only MC.02 runs', () => {
    assert.deepEqual(planOf('rig02', 'MC.02'), [{ dut: 'MC.02', files: [RIG01, RIG02] }]);
  });

  test('[test-rig/03 §2] with dut=MC.03 only MC.03 runs', () => {
    assert.deepEqual(planOf('rig02', 'MC.03'), [{ dut: 'MC.03', files: [RIG01, RIG02] }]);
  });

  test('[test-rig/03 §2] the files run after rig01, in the order of the name', () => {
    const expected = [{ dut: 'MC.02', files: [RIG01, RIG05, RIG06] }];

    assert.deepEqual(planOf('rig05,rig06', 'MC.02'), expected);
    assert.deepEqual(planOf('rig06,rig05', 'MC.02'), expected);
    assert.deepEqual(planOf('rig06-extension-lost,rig05-extensions', 'MC.02'), expected);
  });

  test('[test-rig/03 §2] rig01 given too, or a name given twice, runs once', () => {
    const expected = [{ dut: 'MC.02', files: [RIG01, RIG05] }];

    assert.deepEqual(planOf('rig05,rig01', 'MC.02'), expected);
    assert.deepEqual(planOf('rig05,rig05', 'MC.02'), expected);
    assert.deepEqual(planOf('rig05,rig05-extensions', 'MC.02'), expected);
    assert.deepEqual(planOf('rig01', 'MC.02'), [{ dut: 'MC.02', files: [RIG01] }]);
  });

  test('[test-rig/02 §4] on both DUTs, MC.03 leaves out the files it does not have', () => {
    assert.deepEqual(planOf('rig03,rig05'), [
      { dut: 'MC.02', files: [RIG01, RIG03, RIG05] },
      { dut: 'MC.03', files: [RIG01, RIG03] },
    ]);
  });
});

describe('the suite `soak`', () => {
  test('[test-rig/02 §4.4] it runs after rig01 on MC.02 only, also without a dut', () => {
    const expected = [{ dut: 'MC.02', files: [RIG01, SOAK] }];

    assert.deepEqual(planOf('soak'), expected);
    assert.deepEqual(planOf('soak', 'MC.02'), expected);
  });

  test('[test-rig/02 §4.4] on MC.03 it is refused', () => {
    assert.match(refusalOf('soak', 'MC.03'), /MC\.03/);
  });
});

describe('a refused run', () => {
  test('[test-rig/03 §2] an unknown file is refused by name, also beside a known one', () => {
    assert.match(refusalOf('rig77'), /rig77/);
    assert.match(refusalOf('rig05,rig77', 'MC.02'), /rig77/);
    assert.match(refusalOf('rig05-extension', 'MC.02'), /rig05-extension/);
  });

  test('[test-rig/03 §2] an unknown dut is refused by name', () => {
    assert.match(refusalOf('full', 'MC.04'), /MC\.04/);
  });

  test('[test-rig/03 §2] an empty suite is refused', () => {
    assert.match(refusalOf(''), /suite/);
  });

  test('[test-rig/02 §4] tests without a rig01 are refused, not a green run of nothing', () => {
    const files = FILES.filter((file) => file !== RIG01);

    for (const suite of ['full', 'rig05', 'soak']) {
      assert.match(refusalOf(suite, '', files), /rig01/, suite);
    }
    assert.match(refusalOf('full', '', []), /rig01/);
  });
});
