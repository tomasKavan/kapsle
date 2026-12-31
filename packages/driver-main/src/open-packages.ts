import type { ControlSnapshot, LocalizedText } from '@kapsle/module-sdk';

import type { PackagesReading } from './packages-reading.js';

export interface PackagesDeps {
  /** Holds `plugins/` (04 §9.2). */
  readonly stateDir: string;
  /** The last snapshot `main` pushed. */
  readonly snapshot: () => ControlSnapshot;
}

/** How a plugin was last resolved in this worker (04 §7). */
export type Resolution =
  | { readonly status: 'ok'; readonly label: LocalizedText }
  | { readonly status: 'load-failed'; readonly detail: string };

/** Where the `packages` reading comes from (03 §2.3, §2.5). Imports no plugin. */
export interface Packages {
  /** What runs, and what is staged on disk now: `kapsle plugins sync` stages without the driver. */
  read(): Promise<PackagesReading>;
  /** Keeps how `describe` or the probe resolved a plugin; the next `read` shows it. */
  resolved(kind: string, id: string, resolution: Resolution): void;
}

/** Assembles the packages that run: `plugins.json` may change later, they do not (04 §9.2). */
export const openPackages: (deps: PackagesDeps) => Promise<Packages> = () =>
  Promise.resolve({
    read: () => Promise.reject(new Error('NotImplemented: packages')),
    resolved: () => {
      throw new Error('NotImplemented: packages');
    },
  });
