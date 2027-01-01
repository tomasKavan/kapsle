/**
 * This package's own npm name.
 *
 * Stays because removing a frozen API entry needs a Design issue (06-Pipeline §3).
 */
export const packageName: string = '@kapsle/plugin-stage';

export { assembleRoots, type AssembleRootsInput, type RootsAssembly } from './assemble-roots.js';
export {
  builtFromPackages,
  type BuiltFromPackages,
  type DeclaredPackages,
} from './built-from-packages.js';
export type {
  BuiltGeneration,
  BuiltInstall,
  Decide,
  InstallCheck,
  StageBusy,
  StageDecision,
  StageDone,
} from './built-generation.js';
export {
  changePluginsJson,
  type ChangePluginsJsonInput,
  type ChangePluginsJsonResult,
  type DecidePluginsJson,
  type PluginsJsonDecision,
  type PluginsJsonPreview,
} from './change-plugins-json.js';
export { checkGeneration, type GenerationCheck } from './check-generation.js';
export { createNpmRunner, type NpmRunnerDeps } from './create-npm-runner.js';
export { discardNext } from './discard-next.js';
export { readPointer, type GenerationPointer } from './generation-pointer.js';
export { tryLock } from './lock.js';
export { NpmError, type NpmErrorKind } from './npm-error.js';
export type { NpmChild, NpmCommand, NpmExit, NpmHost } from './npm-host.js';
export type { InstalledPackage, NpmRunner, NpmRunOptions } from './npm-runner.js';
export {
  readPackageLock,
  type DependencyLists,
  type LockEntry,
  type LockPackages,
} from './package-lock.js';
export type { PackageSource } from './package-source.js';
export { readPluginsJson, type PluginsJson } from './read-plugins-json.js';
export { replaceFile } from './replace-file.js';
export { stageInstall, type StageInstallInput, type StageInstallResult } from './stage-install.js';
export { stageRemoval, type StageRemovalInput, type StageRemovalResult } from './stage-removal.js';
export {
  stageRollback,
  type StageRollbackInput,
  type StageRollbackResult,
} from './stage-rollback.js';
export {
  stageSync,
  type StageSyncDeps,
  type StageSyncInput,
  type StageSyncResult,
} from './stage-sync.js';
export type { StageDeps, StageTarget } from './stage-target.js';
