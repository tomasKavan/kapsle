import { createHash } from 'node:crypto';

import { NpmError } from '../npm-error.js';
import { dependencyLists, type DependencyLists } from '../package-lock.js';
import type { FakeNpmPackage } from './fake-npm-package.js';

/** A package `FakeNpm` puts, or has put, into a generation. */
export interface FakePackage extends DependencyLists {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  /** Absent: it is in `node_modules` already. */
  readonly files?: FakeNpmPackage['files'];
}

/** `pkg` with the dependencies its `package.json` names, if it has one. */
export function toFakePackage({ name, version, files, integrity }: FakeNpmPackage): FakePackage {
  return {
    ...listsOf(name, files['package.json'] ?? '{}'),
    name,
    version,
    integrity: integrity ?? sha512(JSON.stringify(files)),
    files,
  };
}

/** The `integrity` of `content`, as npm writes it. */
export function sha512(content: string | Uint8Array): string {
  return `sha512-${createHash('sha512').update(content).digest('base64')}`;
}

function listsOf(name: string, packageJson: string): DependencyLists {
  try {
    return dependencyLists.parse(JSON.parse(packageJson));
  } catch (error) {
    throw new NpmError('npm-failed', `package.json of ${name} is not valid: ${String(error)}`);
  }
}
