import type { RootsAssembly } from './assemble-roots.js';
import type { StageBusy } from './built-generation.js';
import type { StageTarget } from './stage-target.js';

/** What the daemon would assemble with the changed `plugins.json`. */
export interface PluginsJsonPreview {
  /** With `current`; without a `current` there are no user packages. */
  readonly current: RootsAssembly;
  /** With `next`; left out when nothing is staged. */
  readonly next?: RootsAssembly;
}

/**
 * The caller's last word, asked under the lock before the file is written. `discard` writes
 * nothing: a change that is `in-use` (03 §2.5). When it throws, nothing is written either.
 */
export type DecidePluginsJson = (
  preview: PluginsJsonPreview,
) => PluginsJsonDecision | Promise<PluginsJsonDecision>;

/** The answer of a `DecidePluginsJson`. */
export type PluginsJsonDecision = 'write' | 'discard';

/** One package to enable or disable. */
export interface ChangePluginsJsonInput extends StageTarget {
  readonly change: 'enable' | 'disable';
  readonly name: string;
  /** Left out: `write`. Not asked when the change is refused. */
  readonly decide?: DecidePluginsJson;
}

/** Every `ok: false` wrote nothing. */
export type ChangePluginsJsonResult =
  | {
      readonly ok: true;
      readonly outcome: 'written' | 'discarded';
      readonly preview: PluginsJsonPreview;
    }
  | StageBusy
  /**
   * `builtin`: the name of a built-in package, also when there is a user copy. `unknown-package`:
   * the name is in no root, and an enable does not find it in `plugins.json` either.
   */
  | {
      readonly ok: false;
      readonly kind: 'builtin' | 'unknown-package';
      readonly message: string;
    };

/**
 * Enables or disables one package in `plugins.json`; the next start follows it (04 §9.2). A broken
 * file is replaced by one that disables every system and user package, with the change applied.
 *
 * Rejects when the file cannot be written; the old one is then still there.
 */
export function changePluginsJson(input: ChangePluginsJsonInput): Promise<ChangePluginsJsonResult> {
  return Promise.reject(new Error(`NotImplemented: ${input.change} in plugins.json`));
}
