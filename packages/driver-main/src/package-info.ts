import type {
  AssembledPackage,
  Assembly,
  ControlSnapshot,
  InstanceKey,
  LocalizedText,
} from '@kapsle/module-sdk';

import { SECTIONS } from './candidate.js';
import type { PackageInfo, PluginInfo } from './packages-reading.js';

/** How a plugin was last resolved in this worker (04 §7). */
export type Resolution =
  | { readonly status: 'ok'; readonly label: LocalizedText }
  | { readonly status: 'load-failed'; readonly detail: string };

interface PluginName {
  readonly kind: string;
  readonly id: string;
}

/** What the items of one assembly are made from. */
export interface PackageInfoDeps {
  readonly assembly: Assembly;
  readonly snapshot: ControlSnapshot;
  /** `undefined` for a plugin this worker did not resolve. */
  readonly resolutionOf: (kind: string, id: string) => Resolution | undefined;
}

/** Whether `pkg` has the plugin. The active package wins; without one, each that names it has it. */
function holds({ manifest }: Assembly, pkg: AssembledPackage, { kind, id }: PluginName): boolean {
  const active = manifest.plugins.get(kind)?.get(id);
  if (active !== undefined) return active.root === pkg.root;
  return pkg.contributes.some((plugin) => plugin.kind === kind && plugin.id === id);
}

/** The entries whose type or nested plugin is in `pkg` (03 §2.5). */
function usedBy({ assembly, snapshot }: PackageInfoDeps, pkg: AssembledPackage): InstanceKey[] {
  const { config, nested } = snapshot;
  return SECTIONS.flatMap((section) =>
    Object.entries(config[section]).flatMap(([id, { entry }]) => {
      const key: InstanceKey = `${section}.${id}`;
      const type = { kind: section === 'apis' ? 'api' : 'driver', id: entry.type };
      const used = [type, ...(nested[key] ?? [])];
      return used.some((plugin) => holds(assembly, pkg, plugin)) ? [key] : [];
    }),
  );
}

function pluginState(
  { assembly, resolutionOf }: PackageInfoDeps,
  pkg: AssembledPackage,
  { kind, id }: PluginName,
): Pick<PluginInfo, 'status' | 'detail' | 'label'> {
  if (pkg.status !== 'active') return { status: 'unresolved' };
  const unknown = assembly.unknownKinds.find(
    (plugin) => plugin.package === pkg.name && plugin.kind === kind && plugin.id === id,
  );
  if (unknown !== undefined) return { status: 'unknown-kind', detail: unknown.detail };
  return resolutionOf(kind, id) ?? { status: 'unresolved' };
}

/** As the `defines` entry of the kind says, also when its package is not active. */
function isKeptOutside({ manifest, packages }: Assembly, kind: string): boolean {
  const defined =
    manifest.kinds.get(kind) ??
    packages.flatMap(({ defines }) => defines).find((entry) => entry.kind === kind);
  return defined?.keptOutside === true;
}

/** The item of `pkg`, without what is staged for it (03 §2.3). */
export function packageInfo(deps: PackageInfoDeps, pkg: AssembledPackage): PackageInfo {
  const { name, version, source, status, requires, defines, contributes } = pkg;
  return {
    name,
    version,
    source,
    status,
    ...(pkg.status !== 'active' && { detail: pkg.detail }),
    requires,
    defines: defines.map(({ kind }) => ({ kind })),
    usedBy: usedBy(deps, pkg),
    plugins: contributes.map(({ kind, id }) => ({
      kind,
      id,
      ...pluginState(deps, pkg, { kind, id }),
      ...(isKeptOutside(deps.assembly, kind) && { keptOutside: true }),
    })),
  };
}
