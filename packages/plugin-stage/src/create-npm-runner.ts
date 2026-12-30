import { resolve } from 'node:path';
import { SystemClock, type Clock } from '@kapsle/module-sdk';
import { z } from 'zod';

import { readDirectPackages, type DirectPackage } from './direct-packages.js';
import { findTarballPackage } from './find-tarball-package.js';
import { nodeNpmHost } from './node-npm-host.js';
import { NpmCall } from './npm-call.js';
import { NpmError } from './npm-error.js';
import type { NpmHost } from './npm-host.js';
import type { InstalledPackage, NpmRunner } from './npm-runner.js';
import { splitPackageSpec } from './package-spec.js';

/** What a test replaces in the real `NpmRunner` (basics/03 §1.1.6); absent means the real one. */
export interface NpmRunnerDeps {
  readonly host?: NpmHost;
  /** Measures the deadline. */
  readonly clock?: Clock;
}

const FLAGS = [
  '--omit=dev',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--no-update-notifier',
] as const;

/** The `NpmRunner` that spawns the `npm` of the running Node (04 §9.3). */
export function createNpmRunner(deps: NpmRunnerDeps = {}): NpmRunner {
  const { host = nodeNpmHost(), clock = new SystemClock() } = deps;
  return {
    async install(spec, dir, opts) {
      const npm = new NpmCall(host, clock, dir, opts);
      const args = ['install', ...FLAGS, ...npm.source, '--', spec];
      const tarball = tarballOf(spec, dir);
      if (tarball !== undefined) {
        const before = await readDirectPackages(dir);
        await npm.run(args);
        const after = await readDirectPackages(dir);
        return toInstalled(await findTarballPackage(tarball, before, after), spec);
      }
      await npm.run(args);
      const { name } = splitPackageSpec(spec);
      const direct = await readDirectPackages(dir);
      const installed = toInstalled(
        direct.find((pkg) => pkg.name === name),
        spec,
      );
      const publisher = await lookUpPublisher(npm, installed);
      return publisher === undefined ? installed : { ...installed, publisher };
    },
    async remove(name, dir, opts) {
      const npm = new NpmCall(host, clock, dir, opts);
      await npm.run(['uninstall', ...FLAGS, ...npm.source, '--', name]);
    },
  };
}

/** The path of the tarball `spec` names; `undefined` for a package from the registry. */
function tarballOf(spec: string, dir: string): string | undefined {
  if (!spec.startsWith('file:') && !spec.endsWith('.tgz')) return undefined;
  // `file:/x`, `file:///x` and `file:x` are all valid for npm.
  return resolve(dir, spec.replace(/^file:(\/\/(?=\/))?/, ''));
}

function toInstalled(found: DirectPackage | undefined, spec: string): InstalledPackage {
  if (found === undefined) {
    throw new NpmError('npm-failed', `npm did not record the package of ${spec} in its lock`);
  }
  const { name, version, integrity } = found;
  return { name, version, integrity };
}

async function lookUpPublisher(npm: NpmCall, pkg: InstalledPackage): Promise<string | undefined> {
  const spec = `${pkg.name}@${pkg.version}`;
  const output = await npm.run(['view', spec, '_npmUser.name', '--json', ...npm.source]);
  // npm prints nothing for a field the registry does not have.
  if (output.trim() === '') return undefined;
  try {
    return z.string().parse(JSON.parse(output));
  } catch {
    throw new NpmError('npm-failed', `npm view ${spec} did not answer a publisher: ${output}`);
  }
}
