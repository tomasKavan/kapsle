import { readFile } from 'node:fs/promises';

import { createDutSsh, createHostIo, createRig, parseRigFile } from '@kapsle/rig';
import type { DutName, DutSsh, HostIo, Name, Rig, RigFile } from '@kapsle/rig';
import { afterAll, beforeAll, inject } from 'vitest';

import { addressOf } from './address-of.js';
import { baseConfigOf, configText, type RigConfig } from './base-config.js';
import { createDutFileCopy } from './dut-file-copy.js';
import { createDut, type Dut } from './dut.js';

/** Where the host has the real file (test-rig/02 §1). */
const RIG_FILE = '/etc/kapsle-rig/rig.yaml';

/**
 * For `getRig()` at the start of a file: the other DUT shuts down in at most 60 s (test-rig/02 §2),
 * the wanted one boots in at most 3 minutes (`createRig`). The rest is reserve.
 */
const START_DEADLINE_MS = 6 * 60_000;

/** Two commands over SSH of 1 minute each, then 2 minutes for the WS API (`dut.ts`), and reserve. */
const BASE_CONFIG_DEADLINE_MS = 5 * 60_000;

/** What a rig test works with (basics/03 §2.2). */
export interface RigBench {
  readonly rig: Rig;
  readonly dut: Dut;
  /** The address in `kapsle` of a name: `at('MC.02.RO.21')` (test-rig/02 §1.1). */
  readonly at: (name: Name) => string;
  /**
   * The `tolerance` of `rig.yaml`, in volts, by the DUT end of an analog wire or by either end of an
   * analog loop. Throws with the name for an end that has none, and for a host output that feeds
   * several analog wires, since each of them has its own.
   */
  readonly toleranceOf: (end: Name) => number;
  /** Of this DUT. A file that needs a changed one writes `configText({ ...baseConfig, … })`. */
  readonly baseConfig: RigConfig;
}

/** The rig of one test file. */
export interface RigPlatform {
  /**
   * The first call gives power to the DUT of the run only, then resets the rig; every later call
   * gives the same bench. Rejects before anything moves when the run names no DUT or an unknown one,
   * and when `rig.yaml` is missing or wrong; the error holds the path and every problem.
   */
  getRig(): Promise<RigBench>;
  /**
   * Writes the base configuration of the DUT and restarts `kapsle` on it. Resolves once the WS API
   * answers; rejects with the reason when it cannot be written, as without `kapsle`.
   */
  useBaseConfig(): Promise<void>;
  /**
   * For a file that brings its own configuration, or installs `kapsle` first. Called at the top of
   * the file, outside its tests, it keeps `startOnBaseConfig` from touching `kapsle`.
   */
  bringOwnConfig(): void;
  /** `bringOwnConfig()` was called. */
  readonly bringsOwnConfig: boolean;
  /** Closes the connection to the DUT, if there is one. The rig stays as it is. */
  close(): Promise<void>;
}

/** What a `RigPlatform` is made of. The rig tests pass nothing. */
export interface RigPlatformDeps {
  /** The DUT of the run; by default what the project `e2e-rig` provides as `rigDut`. */
  readonly dut?: string;
  /** The path of `rig.yaml`; `/etc/kapsle-rig/rig.yaml` by default. */
  readonly rigFile?: string;
  /** The I/O of this host by default. */
  readonly io?: HostIo;
  /** The logins of `rig.yaml` by default. */
  readonly ssh?: DutSsh;
  /** `createDut` by default; for a test without a WS API that could come back after a restart. */
  readonly makeDut?: typeof createDut;
}

/** It reads nothing and moves nothing before the first `getRig()`. */
export function createRigPlatform(deps: RigPlatformDeps = {}): RigPlatform {
  const { makeDut = createDut } = deps;
  let bench: Promise<RigBench> | undefined;
  let bringsOwnConfig = false;

  const start = async (): Promise<RigBench> => {
    const name = dutNameOf(deps.dut ?? inject('rigDut'));
    const file = await readRigFile(deps.rigFile ?? RIG_FILE);
    const entry = file.duts[name];
    const baseConfig = baseConfigOf(name, entry);
    const ssh = deps.ssh ?? createDutSsh(file.duts);
    const rig = createRig(file, { io: deps.io ?? createHostIo(), ssh });
    // `use()` first: a reset with no DUT in use gives power to both (test-rig/02 §2)
    await rig.use(name);
    await rig.reset();
    const dut = makeDut(name, entry, { ssh, files: createDutFileCopy(file.duts) });
    return {
      rig,
      dut,
      at: addressOf,
      toleranceOf: (end) => toleranceOf(file, end),
      baseConfig,
    };
  };
  const getRig = (): Promise<RigBench> => (bench ??= start());

  return {
    getRig,
    useBaseConfig: async () => {
      const { dut, baseConfig } = await getRig();
      await dut.writeConfig(configText(baseConfig));
      await dut.restart();
    },
    bringOwnConfig: () => {
      bringsOwnConfig = true;
    },
    get bringsOwnConfig() {
      return bringsOwnConfig;
    },
    close: async () => {
      if (bench === undefined) return;
      // a start that failed has told its caller, and left no connection
      const [started] = await Promise.allSettled([bench]);
      if (started.status === 'fulfilled') started.value.dut.close();
    },
  };
}

/** The platform of the rig tests. */
export const platform: RigPlatform = createRigPlatform();

/** Starts the file, or the suite it is called in, with the bench, and closes the platform after it. */
export function startOnRig(rigPlatform: Pick<RigPlatform, 'getRig' | 'close'>): void {
  beforeAll(async () => {
    await rigPlatform.getRig();
  }, START_DEADLINE_MS);
  afterAll(() => rigPlatform.close());
}

/**
 * After `startOnRig`: goes on with the base configuration, unless the file brings its own. The hook
 * runs when the whole file is loaded, so it knows of a `bringOwnConfig()` at its top.
 */
export function startOnBaseConfig(
  rigPlatform: Pick<RigPlatform, 'useBaseConfig' | 'bringsOwnConfig'>,
): void {
  beforeAll(async () => {
    if (!rigPlatform.bringsOwnConfig) await rigPlatform.useBaseConfig();
  }, BASE_CONFIG_DEADLINE_MS);
}

/** @param name `undefined` in a project that provides no `rigDut` */
function dutNameOf(name: string | undefined): DutName {
  if (name === 'MC.02' || name === 'MC.03') return name;
  throw new Error(`KAPSLE_RIG_DUT must be MC.02 or MC.03, it is '${name ?? ''}'`);
}

function toleranceOf({ wires, loops }: RigFile, end: Name): number {
  const [tolerance, ...others] = [...wires, ...loops].flatMap((wire) =>
    (wire.from === end || wire.to === end) && wire.tolerance !== undefined ? [wire.tolerance] : [],
  );
  if (tolerance === undefined) throw new Error(`rig.yaml has no tolerance for the end '${end}'`);
  if (others.length > 0) {
    throw new Error(`rig.yaml has more than one tolerance for the end '${end}': name the DUT end`);
  }
  return tolerance;
}

async function readRigFile(path: string): Promise<RigFile> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(`${path} cannot be read: ${String(error)}`, { cause: error });
  }
  const parsed = parseRigFile(text);
  if (!parsed.ok) throw new Error([`${path} is wrong:`, ...parsed.problems].join('\n'));
  return parsed.value;
}
