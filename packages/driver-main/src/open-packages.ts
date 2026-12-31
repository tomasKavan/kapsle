import { join } from 'node:path';

import type { AssembledPackage, ControlSnapshot } from '@kapsle/module-sdk';
import { assembleRoots, readPointer, type RootsAssembly } from '@kapsle/plugin-stage';

import { packageInfo, type Resolution } from './package-info.js';
import type { PackageInfo, PackagesReading } from './packages-reading.js';

export interface PackagesDeps {
  /** Holds `plugins/` (04 §9.2). */
  readonly stateDir: string;
  /** The last snapshot `main` pushed. */
  readonly snapshot: () => ControlSnapshot;
}

/** The packages this daemon started with. */
export interface RunningPackages {
  readonly assembly: RootsAssembly;
  /** The directory of their generation; it need not exist. */
  readonly generation: string;
}

/** Where the `packages` reading comes from (03 §2.3, §2.5). Imports no plugin. */
export interface Packages {
  readonly running: RunningPackages;
  /** What runs, and what is staged on disk now: `kapsle plugins sync` stages without the driver. */
  read(): Promise<PackagesReading>;
  /** Keeps how `describe` or the probe resolved a plugin; the next `read` shows it. */
  resolved(kind: string, id: string, resolution: Resolution): void;
}

/** The same package in the same root, in any version. */
const isCopyOf =
  (pkg: AssembledPackage) =>
  ({ name, source }: AssembledPackage): boolean =>
    name === pkg.name && source === pkg.source;

/** What the restart does to a package that runs. Its one field shows an update before a disable. */
function stagedChange(
  now: AssembledPackage,
  staged: AssembledPackage | undefined,
): Pick<PackageInfo, 'pending' | 'next'> {
  if (staged === undefined) return { pending: 'remove' };
  if (staged.version !== now.version) return { pending: 'update', next: staged.version };
  const isDisabled = staged.status === 'disabled';
  if (isDisabled === (now.status === 'disabled')) return {};
  return { pending: isDisabled ? 'disable' : 'enable' };
}

/** Assembles the packages that run: `plugins.json` may change later, they do not (04 §9.2). */
export async function openPackages({ stateDir, snapshot }: PackagesDeps): Promise<Packages> {
  const pluginsDir = join(stateDir, 'plugins');
  const assemble = (generation: string): Promise<RootsAssembly> => {
    const { roots, kapsleVersion } = snapshot().plugins;
    return assembleRoots({ roots, stateDir, generation, kapsleVersion });
  };
  const current = (await readPointer(pluginsDir, 'current')) ?? join(pluginsDir, 'current');
  const running = await assemble(current);

  const resolutions = new Map<string, Resolution>();
  const keyOf = (kind: string, id: string): string => JSON.stringify([kind, id]);

  return {
    running: { assembly: running, generation: current },
    read: async () => {
      const next = await readPointer(pluginsDir, 'next');
      const previous = await readPointer(pluginsDir, 'previous');
      const staged = await assemble(next ?? current);

      // taken after the last wait, so a change of it meanwhile is not lost
      const now = snapshot();
      const ofRunning = {
        assembly: running,
        snapshot: now,
        resolutionOf: (kind: string, id: string) => resolutions.get(keyOf(kind, id)),
      };
      // this worker resolves only what runs
      const ofStaged = { assembly: staged, snapshot: now, resolutionOf: () => undefined };
      const list: readonly PackageInfo[] = [
        ...running.packages.map((pkg) => ({
          ...packageInfo(ofRunning, pkg),
          ...stagedChange(pkg, staged.packages.find(isCopyOf(pkg))),
        })),
        ...staged.packages
          .filter((pkg) => !running.packages.some(isCopyOf(pkg)))
          .map((pkg) => ({
            ...packageInfo(ofStaged, pkg),
            pending: 'install' as const,
            next: pkg.version,
          })),
      ];

      const { locked, packages: declared } = now.plugins;
      return {
        // `next` may differ only in dependencies, which are no items
        pending: next !== undefined || list.some(({ pending }) => pending !== undefined),
        hasPrevious: previous !== undefined,
        locked,
        ...(declared !== undefined && { declared }),
        list,
      };
    },
    resolved: (kind, id, resolution) => {
      resolutions.set(keyOf(kind, id), resolution);
    },
  };
}
