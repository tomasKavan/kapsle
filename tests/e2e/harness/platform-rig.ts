import { readFile } from 'node:fs/promises';

import { createHostIo, createRig, parseRigFile } from '@kapsle/rig';
import type { DutName, DutSsh, HostIo, Name, Rig, RigFile } from '@kapsle/rig';
import { afterAll, beforeAll, inject } from 'vitest';

import { addressOf } from './address-of.js';
import { createDutSsh } from './dut-ssh.js';
import { createDut, type Dut } from './dut.js';

/** Where the host has the real file (test-rig/02 §1). */
const RIG_FILE = '/etc/kapsle-rig/rig.yaml';

/**
 * For `getRig()` at the start of a file: the other DUT shuts down in at most 60 s (test-rig/02 §2),
 * the wanted one boots in at most 3 minutes (`createRig`). The rest is reserve.
 */
const START_DEADLINE_MS = 6 * 60_000;

/** What a rig test works with (basics/03 §2.2). */
export interface RigBench {
  readonly rig: Rig;
  readonly dut: Dut;
  /** The address in `kapsle` of a name: `at('MC.02.RO.21')` (test-rig/02 §1.1). */
  readonly at: (name: Name) => string;
}

/** The rig of one test file. */
export interface RigPlatform {
  /**
   * The first call gives power to the DUT of the run only, then resets the rig; every later call
   * gives the same bench. Rejects before anything moves when the run names no DUT or an unknown one,
   * and when `rig.yaml` is missing or wrong; the error holds the path and every problem.
   */
  getRig(): Promise<RigBench>;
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
}

/** It reads nothing and moves nothing before the first `getRig()`. */
export function createRigPlatform(deps: RigPlatformDeps = {}): RigPlatform {
  let bench: Promise<RigBench> | undefined;

  const start = async (): Promise<RigBench> => {
    const name = dutNameOf(deps.dut ?? inject('rigDut'));
    const file = await readRigFile(deps.rigFile ?? RIG_FILE);
    const ssh = deps.ssh ?? createDutSsh(file.duts);
    const rig = createRig(file, { io: deps.io ?? createHostIo(), ssh });
    // `use()` first: a reset with no DUT in use gives power to both (test-rig/02 §2)
    await rig.use(name);
    await rig.reset();
    return { rig, dut: createDut(name, file.duts[name], { ssh }), at: addressOf };
  };

  return {
    getRig: () => (bench ??= start()),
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
export function startOnRig(rigPlatform: RigPlatform): void {
  beforeAll(async () => {
    await rigPlatform.getRig();
  }, START_DEADLINE_MS);
  afterAll(() => rigPlatform.close());
}

/** @param name `undefined` in a project that provides no `rigDut` */
function dutNameOf(name: string | undefined): DutName {
  if (name === 'MC.02' || name === 'MC.03') return name;
  throw new Error(`KAPSLE_RIG_DUT must be MC.02 or MC.03, it is '${name ?? ''}'`);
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
