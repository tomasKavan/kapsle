import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { NpmError, type NpmErrorKind } from '../npm-error.js';
import type { InstalledPackage, NpmRunner, NpmRunOptions } from '../npm-runner.js';
import { splitPackageSpec } from '../package-spec.js';

/** A package version the registry behind `FakeNpm` knows. */
export interface FakeNpmPackage {
  readonly name: string;
  readonly version: string;
  /** Path in the package → content. */
  readonly files: Readonly<Record<string, string>>;
  /** Absent: computed from `files`. */
  readonly integrity?: string;
  readonly publisher?: string;
}

/** One call of the code under test. */
export interface FakeNpmRun {
  readonly op: 'install' | 'remove';
  /** Of a removal, the name. */
  readonly spec: string;
  readonly dir: string;
  readonly registry: string;
}

/**
 * npm and the registry behind it, scripted (04 §11). It writes to disk, only below the `dir` of a
 * call. An install takes an exact version or `latest`; any other spec is `npm-failed`.
 */
export class FakeNpm implements NpmRunner {
  private readonly published: FakeNpmPackage[] = [];
  private readonly failures: NpmErrorKind[] = [];
  private readonly calls: FakeNpmRun[] = [];

  /** Every call in order, failed ones too. */
  get runs(): readonly FakeNpmRun[] {
    return this.calls;
  }

  /** Makes a version known to the registry. The last one published is `latest`. */
  publish(pkg: FakeNpmPackage): void {
    this.published.push(pkg);
  }

  /**
   * A tarball for a `FakeNpm`, this one or another: written to a file, its path or `file:` installs
   * the package. The registry does not know it.
   */
  pack(pkg: Pick<FakeNpmPackage, 'name' | 'version' | 'files'>): Uint8Array {
    throw new Error(`NotImplemented: pack ${pkg.name}@${pkg.version}`);
  }

  /** The next `times` installs or removals fail so. */
  fail(kind: NpmErrorKind, times = 1): void {
    for (let i = 0; i < times; i += 1) this.failures.push(kind);
  }

  async install(spec: string, dir: string, opts: NpmRunOptions): Promise<InstalledPackage> {
    this.begin({ op: 'install', spec, dir, registry: opts.registry });
    const wanted = splitPackageSpec(spec);
    const pkg = this.published.findLast(
      ({ name, version }) =>
        name === wanted.name && (wanted.version === 'latest' || wanted.version === version),
    );
    if (pkg === undefined) throw new NpmError('npm-failed', `404 Not Found - ${spec}`);

    const { name, version, files, integrity = integrityOf(files), publisher } = pkg;
    const target = packageDir(dir, name);
    // An update leaves no file of the old version.
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    for (const [path, content] of Object.entries(files)) {
      const file = join(target, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    }
    return { name, version, integrity, ...(publisher === undefined ? {} : { publisher }) };
  }

  async remove(name: string, dir: string, opts: NpmRunOptions): Promise<void> {
    this.begin({ op: 'remove', spec: name, dir, registry: opts.registry });
    // Like npm, it succeeds when the package is not there.
    await rm(packageDir(dir, name), { recursive: true, force: true });
  }

  /** Records the call, and fails it when `fail` said so. */
  private begin(run: FakeNpmRun): void {
    this.calls.push(run);
    const kind = this.failures.shift();
    if (kind !== undefined) throw new NpmError(kind, `scripted: ${kind}`);
  }
}

const packageDir = (dir: string, name: string): string => join(dir, 'node_modules', name);

const integrityOf = (files: FakeNpmPackage['files']): string =>
  `sha512-${createHash('sha512').update(JSON.stringify(files)).digest('base64')}`;
