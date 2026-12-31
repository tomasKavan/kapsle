import type {
  InstanceKey,
  LocalizedText,
  PackageStatus,
  PluginSource,
  PluginStatus,
} from '@kapsle/module-sdk';

/** The `packages` reading (03 §2.3). */
export interface PackagesReading {
  /** Staged changes wait for a restart. */
  readonly pending: boolean;
  /** There is a generation to roll back to (04 §9.2). */
  readonly hasPrevious: boolean;
  readonly locked: boolean;
  /** `main.plugins.packages`, when set. */
  readonly declared?: Readonly<Record<string, string>>;
  readonly list: readonly PackageInfo[];
}

/** One package of the three roots, as it runs; a staged change is in `pending` and `next`. */
export interface PackageInfo {
  readonly name: string;
  readonly version: string;
  readonly source: PluginSource;
  readonly status: PackageStatus;
  /** Why it is not `active`. */
  readonly detail?: string;
  readonly pending?: 'install' | 'update' | 'remove' | 'enable' | 'disable';
  /** The staged version, for `install` and `update`. */
  readonly next?: string;
  readonly requires: Readonly<Record<string, string>>;
  readonly defines: readonly { readonly kind: string; readonly label?: LocalizedText }[];
  /** Config entries whose type or nested plugin is in this package. */
  readonly usedBy: readonly InstanceKey[];
  readonly plugins: readonly PluginInfo[];
}

/** One plugin a package contributes. */
export interface PluginInfo {
  readonly kind: string;
  readonly id: string;
  /** Known once the plugin was described. */
  readonly label?: LocalizedText;
  readonly status: PluginStatus;
  readonly detail?: string;
  /** Data outside config names plugins of this kind (04 §5.1). */
  readonly keptOutside?: true;
}
