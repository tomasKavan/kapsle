/**
 * This package's own npm name.
 *
 * Stays because removing a frozen API entry needs a Design issue (06-Pipeline §3).
 */
export const packageName: string = '@kapsle/plugin-stage';

export { createNpmRunner, type NpmRunnerDeps } from './create-npm-runner.js';
export { tryLock } from './lock.js';
export { NpmError, type NpmErrorKind } from './npm-error.js';
export type { NpmChild, NpmCommand, NpmExit, NpmHost } from './npm-host.js';
export type { InstalledPackage, NpmRunner, NpmRunOptions } from './npm-runner.js';
