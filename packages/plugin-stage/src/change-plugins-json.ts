import { join } from 'node:path';
import { assembleManifest } from '@kapsle/module-sdk';

import { addedPackageNames } from './added-package-names.js';
import type { RootsAssembly } from './assemble-roots.js';
import type { StageBusy } from './built-generation.js';
import { readPointer } from './generation-pointer.js';
import { pluginRoots } from './plugin-roots.js';
import { readPluginsJson } from './read-plugins-json.js';
import { replaceFile } from './replace-file.js';
import type { StageTarget } from './stage-target.js';
import { withLock } from './with-lock.js';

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
export async function changePluginsJson(
  input: ChangePluginsJsonInput,
): Promise<ChangePluginsJsonResult> {
  const { stateDir, roots, kapsleVersion, change, name, decide = () => 'write' } = input;
  return withLock(stateDir, async (pluginsDir): Promise<ChangePluginsJsonResult> => {
    const current = (await readPointer(pluginsDir, 'current')) ?? join(pluginsDir, 'current');
    const next = await readPointer(pluginsDir, 'next');

    const file = await readPluginsJson(stateDir);
    const old = file.ok ? file.disabled : await namesOfBroken(input, pluginsDir);
    const others = old.filter((each) => each !== name);
    const disabled = change === 'disable' ? [...others, name] : others;

    const assemble = (generation: string): Promise<RootsAssembly> =>
      assembleManifest({ roots: pluginRoots(roots, [generation]), disabled, kapsleVersion });
    const preview: PluginsJsonPreview = Object.freeze({
      current: await assemble(current),
      ...(next !== undefined && { next: await assemble(next) }),
    });

    const inRoots = [...preview.current.packages, ...(preview.next?.packages ?? [])];
    const builtIns = new Set(
      inRoots.filter(({ source }) => source === 'builtin').map((pkg) => pkg.name),
    );
    if (builtIns.has(name)) {
      const message = `package \`${name}\` is built in, it cannot be enabled or disabled`;
      return { ok: false, kind: 'builtin', message };
    }
    const mayBeListed = !file.ok || file.disabled.includes(name);
    const isKnown = inRoots.some((pkg) => pkg.name === name);
    if (!isKnown && !(change === 'enable' && mayBeListed)) {
      const message = `package \`${name}\` is not installed`;
      return { ok: false, kind: 'unknown-package', message };
    }

    if ((await decide(preview)) === 'discard') return { ok: true, outcome: 'discarded', preview };
    // a user copy brings the name of a built-in into the new list of a broken file
    const list = file.ok ? disabled : disabled.filter((each) => !builtIns.has(each));
    const text = `${JSON.stringify({ disabled: list }, null, 2)}\n`;
    await replaceFile(join(pluginsDir, 'plugins.json'), text);
    return { ok: true, outcome: 'written', preview };
  });
}

/** What the new list of a broken file starts with: all that is installed (04 §9.2). */
async function namesOfBroken(
  { roots, kapsleVersion }: StageTarget,
  pluginsDir: string,
): Promise<readonly string[]> {
  const generations = (['current', 'next', 'previous'] as const).map((pointer) =>
    join(pluginsDir, pointer),
  );
  return addedPackageNames(pluginRoots(roots, generations), kapsleVersion);
}
