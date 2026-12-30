import type { NpmErrorKind } from '../npm-error.js';
import type { InstalledPackage, NpmRunner, NpmRunOptions } from '../npm-runner.js';

/** A package version the registry behind `FakeNpm` knows. */
export interface FakeNpmPackage {
  readonly name: string;
  readonly version: string;
  /** Path in the package → content. */
  readonly files: Readonly<Record<string, string>>;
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
  /** Every call in order, failed ones too. */
  get runs(): readonly FakeNpmRun[] {
    throw new Error('NotImplemented: FakeNpm.runs');
  }

  /** Makes a version known to the registry. */
  publish(pkg: FakeNpmPackage): void {
    throw new Error(`NotImplemented: FakeNpm.publish of ${pkg.name}`);
  }

  /** The next `times` installs or removals fail so. */
  fail(kind: NpmErrorKind, times = 1): void {
    throw new Error(`NotImplemented: FakeNpm.fail ${kind}, ${String(times)} times`);
  }

  install(spec: string, dir: string, opts: NpmRunOptions): Promise<InstalledPackage> {
    return Promise.reject(
      new Error(`NotImplemented: FakeNpm.install of ${spec} in ${dir} from ${opts.registry}`),
    );
  }

  remove(name: string, dir: string, opts: NpmRunOptions): Promise<void> {
    return Promise.reject(
      new Error(`NotImplemented: FakeNpm.remove of ${name} in ${dir} from ${opts.registry}`),
    );
  }
}
