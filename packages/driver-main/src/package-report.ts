import type { InstanceKey, PackageStatus, PluginStatus } from '@kapsle/module-sdk';

/** What an install would do, or did (03 §2.5). */
export interface PackageReport {
  readonly name: string;
  readonly version: string;
  /** The npm account that published the version; absent for a `.tgz`, or when npm names none. */
  readonly publisher?: string;
  /** The sha512, from npm. */
  readonly integrity: string;
  readonly requires: Readonly<Record<string, { readonly range: string; readonly met: boolean }>>;
  /** As it would be after the restart. */
  readonly status: PackageStatus;
  /** Why it is not `active`. */
  readonly detail?: string;
  readonly plugins: readonly {
    readonly kind: string;
    readonly id: string;
    readonly status: PluginStatus;
    readonly detail?: string;
  }[];
  readonly changes: readonly PackageChange[];
  /** Entries whose type or nested plugin is in this package, or is lost with the change. */
  readonly usedBy: readonly InstanceKey[];
}

/** A package the restart adds (no `from`), changes, or removes (no `to`); dependencies too. */
export interface PackageChange {
  readonly name: string;
  readonly from?: string;
  readonly to?: string;
}
