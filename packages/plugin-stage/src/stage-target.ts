import type { PluginSettings } from '@kapsle/module-sdk';

import type { NpmRunner } from './npm-runner.js';

/** The daemon a generation is staged for. */
export interface StageTarget {
  /** Holds `plugins/`, which is created when it is missing (04 §9.2). */
  readonly stateDir: string;
  /** The roots before the user root (04 §9.1). */
  readonly roots: Readonly<PluginSettings['roots']>;
  /** The release, which `requires.kapsle` is checked against (04 §3). */
  readonly kapsleVersion: string;
}

/** What a test replaces (basics/03 §1.1.6); absent means the real one. */
export interface StageDeps {
  readonly npm?: NpmRunner;
}
