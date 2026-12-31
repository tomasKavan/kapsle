import { relative } from 'node:path';
import { rcompare, satisfies, subset, valid } from 'semver';

import { NpmError, type NpmErrorKind } from '../npm-error.js';
import type { InstalledPackage, NpmRunner, NpmRunOptions } from '../npm-runner.js';
import { splitPackageSpec } from '../package-spec.js';
import { tarballPath } from '../tarball-path.js';
import { readFakeGeneration, writeFakeGeneration } from './fake-generation.js';
import type { FakeNpmPackage } from './fake-npm-package.js';
import { toFakePackage, type FakePackage } from './fake-package.js';
import { packFakeTarball, readFakeTarball } from './fake-tarball.js';
import { resolveFakeTree } from './fake-tree.js';

export type { FakeNpmPackage };

/** One call of the code under test. */
export interface FakeNpmRun {
  readonly op: 'install' | 'remove';
  /** Of a removal, the name. */
  readonly spec: string;
  readonly dir: string;
  readonly registry: string;
}

/** What an install puts into the generation. */
interface Wanted {
  readonly target: FakePackage;
  /** What `package.json` saves for it. */
  readonly saved: string;
  readonly publisher?: string | undefined;
}

/**
 * npm and the registry behind it (04 §11). It keeps `node_modules`, `package.json` and the lock in
 * the `dir` of a call, and writes nowhere else. An install takes `name@` with an exact version, a
 * range or `latest`, or a file with the bytes of `pack`; any other spec is `npm-failed`.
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
    return packFakeTarball(pkg);
  }

  /** The next `times` installs or removals fail so. */
  fail(kind: NpmErrorKind, times = 1): void {
    for (let i = 0; i < times; i += 1) this.failures.push(kind);
  }

  async install(spec: string, dir: string, opts: NpmRunOptions): Promise<InstalledPackage> {
    this.begin({ op: 'install', spec, dir, registry: opts.registry });
    const { target, saved, publisher } = await this.find(spec, dir);
    await this.change(dir, (direct) => ({ ...direct, [target.name]: saved }), target);
    const { name, version, integrity } = target;
    return { name, version, integrity, ...(publisher === undefined ? {} : { publisher }) };
  }

  async remove(name: string, dir: string, opts: NpmRunOptions): Promise<void> {
    this.begin({ op: 'remove', spec: name, dir, registry: opts.registry });
    // Like npm, it succeeds when the package is not there.
    await this.change(dir, (direct) =>
      Object.fromEntries(Object.entries(direct).filter(([other]) => other !== name)),
    );
  }

  /** Records the call, and fails it when `fail` said so. */
  private begin(run: FakeNpmRun): void {
    this.calls.push(run);
    const kind = this.failures.shift();
    if (kind !== undefined) throw new NpmError(kind, `scripted: ${kind}`);
  }

  private async find(spec: string, dir: string): Promise<Wanted> {
    const tarball = tarballPath(spec, dir);
    if (tarball !== undefined) {
      return { target: await readFakeTarball(tarball), saved: `file:${relative(dir, tarball)}` };
    }
    const { name, version: range = '' } = splitPackageSpec(spec);
    const pkg =
      range === 'latest'
        ? this.published.findLast((known) => known.name === name)
        : this.highestFirst().find(
            // For semver an empty range is any version.
            (known) => known.name === name && range !== '' && satisfies(known.version, range),
          );
    if (pkg === undefined) throw new NpmError('npm-failed', `404 Not Found - ${spec}`);
    const { version, publisher } = pkg;
    return { target: toFakePackage(pkg), saved: savedRange(range, version), publisher };
  }

  /** Resolves everything first, so a call that fails changes nothing on disk. */
  private async change(
    dir: string,
    edit: (direct: Readonly<Record<string, string>>) => Readonly<Record<string, string>>,
    target?: FakePackage,
  ): Promise<void> {
    const before = await readFakeGeneration(dir);
    const direct = edit(before.manifest.dependencies ?? {});
    const packages = resolveFakeTree({
      direct,
      installed: before.installed,
      published: this.highestFirst(),
      ...(target === undefined ? {} : { target }),
    });
    await writeFakeGeneration(dir, before, { direct, packages });
  }

  /** What is published, the highest version first; of one version, the last one published. */
  private highestFirst(): readonly FakeNpmPackage[] {
    return this.published
      .filter(({ version }) => valid(version) !== null)
      .reverse()
      .sort((a, b) => rcompare(a.version, b.version));
  }
}

/** npm saves `^version`, but keeps a range that allows less than that. */
function savedRange(spec: string, version: string): string {
  const caret = `^${version}`;
  const isRange = spec !== 'latest' && valid(spec) === null;
  return isRange && !subset(caret, spec) ? spec : caret;
}
