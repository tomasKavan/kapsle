import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import {
  tail,
  type ApplyResult,
  type BoundEndpoint,
  type CallOutcome,
  type ControlSnapshot,
  type InstanceContext,
  type MainControl,
  type ModuleInstance,
  type PluginDescription,
  type Request,
} from '@kapsle/module-sdk';
import type { NpmRunner } from '@kapsle/plugin-stage';

import type { Changeset } from './changeset.js';
import { coalesced } from './coalesced.js';
import { ConfigMethods, isReloading, type Validation, type WriteError } from './config-methods.js';
import type { KeptFile } from './kept-file.js';
import type { MainConfig } from './main-config.js';
import type { MainMethod, MainReading } from './main-devices.js';
import { openPackages, type Packages } from './open-packages.js';
import {
  PackageMethods,
  type DiscardError,
  type InspectError,
  type InstallError,
  type RemoveError,
  type RollbackPackagesError,
  type SwitchError,
} from './package-methods.js';
import type { PackageReport } from './package-report.js';
import { toPackageSource, type PackageSourceArgs } from './package-source-args.js';
import type { RevisionInfo } from './revision-info.js';
import type { StagedChanges } from './staged-changes.js';
import { withinDeadline } from './within-deadline.js';

const TOO_LATE = { ok: false, kind: 'timeout', detail: 'not done by the deadline' } as const;

type Described = CallOutcome<PluginDescription, 'unknown-plugin' | 'load-failed'>;
type Restarted = CallOutcome<void, 'unknown-instance'>;

/** What a test replaces (basics/03 §1.1.6); absent means the real one. */
export interface MainDriverDeps {
  readonly npm?: NpmRunner;
}

/** The `main` driver (03 §2): an adapter over `ctx.mainControl`. */
export class MainDriver implements ModuleInstance<MainConfig> {
  readonly #ctx: InstanceContext;
  readonly #kit: DriverKit;
  readonly #deps: MainDriverDeps;
  #control: MainControl | undefined;
  #snapshot: ControlSnapshot | undefined;
  #readings: readonly (() => void)[] = [];
  #emitPackages: (() => void) | undefined;
  #drained = false;

  constructor(ctx: InstanceContext, deps: MainDriverDeps = {}) {
    this.#ctx = ctx;
    this.#deps = deps;
    this.#kit = driverKit.create(ctx);
  }

  async configure(): Promise<void> {
    const control = this.#ctx.mainControl;
    if (control === undefined) {
      const detail = 'ctx.mainControl is not set';
      this.#ctx.reportFatal(detail);
      throw new Error(detail);
    }
    this.#control = control;
    this.#snapshot = control.snapshot();
    const config = await this.#bindReading('config', () => this.#current().config);
    const instances = await this.#bindReading('instances', () => this.#current().instances);
    const packages = await openPackages({
      stateDir: this.#ctx.stateDir,
      snapshot: () => this.#current(),
    });
    const emitPackages = await this.#bindPackages(packages);
    this.#emitPackages = emitPackages;
    this.#readings = [
      () => {
        config.emit(this.#current().config);
      },
      () => {
        instances.emit(this.#current().instances);
      },
      emitPackages,
    ];
    const resolved: Packages['resolved'] = (kind, id, resolution) => {
      packages.resolved(kind, id, resolution);
      emitPackages();
    };
    await this.#bindMethods(control, resolved);
    await this.#bindConfigMethods(control, resolved);
    await this.#bindPackageMethods(packages, emitPackages);
  }

  start(): Promise<void> {
    const control = this.#control;
    if (control === undefined) return Promise.reject(new Error('start before configure'));
    control.onChange((snapshot) => {
      this.#snapshot = snapshot;
      if (this.#drained) return;
      for (const emit of this.#readings) emit();
    });
    // A change between `configure` and here is not lost.
    this.#snapshot = control.snapshot();
    this.#kit.attach();
    // Read from disk, so a subscriber does not wait for the next change to see what is staged.
    this.#emitPackages?.();
    return Promise.resolve();
  }

  drain(): Promise<void> {
    this.#drained = true;
    return Promise.resolve();
  }

  stop(): Promise<void> {
    return this.drain();
  }

  /** Binds the reading of 03 §2.3 at `name`; `get` gives its current value. */
  async #bindReading(name: string, get: () => unknown): Promise<BoundEndpoint<unknown>> {
    const type = await this.#kit.resolveDeviceKind<MainReading<unknown>>(`main.${name}`);
    const handle = this.#kit.bindDevice(tail(name), type, { '@': {} }).fields['@'];
    if (handle === undefined) throw new Error(`tail ${name}: the field @ is not bound`);
    this.#kit.onGet(handle, get);
    return handle;
  }

  /** Binds the reading `packages`; returns what emits its current value once it is read. */
  async #bindPackages(packages: Packages): Promise<() => void> {
    const handle = await this.#bindReading('packages', () => packages.read());
    return coalesced(
      async () => {
        const value = await packages.read();
        if (!this.#drained) handle.emit(value);
      },
      (error) => {
        this.#ctx.log.error('the packages cannot be read', error);
      },
    );
  }

  /** Binds the methods of 03 §2.4. */
  async #bindMethods(control: MainControl, resolved: Packages['resolved']): Promise<void> {
    const describe: BoundEndpoint<PluginDescription, 'unknown-plugin' | 'load-failed'> =
      await this.#bindMethod('describe');
    const restart: BoundEndpoint<void, 'unknown-instance'> = await this.#bindMethod('restart');
    const reload: BoundEndpoint<void, 'busy'> = await this.#bindMethod('reload');
    const restartDaemon: BoundEndpoint<void> = await this.#bindMethod('restartDaemon');

    this.#kit.onCall(describe, (args: { kind: string; id: string }, req) =>
      this.#describe(args.kind, args.id, req, resolved),
    );
    this.#kit.onCall(restart, (args: { key: string }, req) =>
      this.#restart(control, args.key, req),
    );
    this.#kit.onCall(reload, () => this.#reload(control));
    this.#kit.onCall(restartDaemon, () => {
      this.#unawaited('restartDaemon', control.restartDaemon());
      return Promise.resolve({ ok: true, result: undefined });
    });
  }

  /** Binds the config methods of 03 §2.4. */
  async #bindConfigMethods(control: MainControl, resolved: Packages['resolved']): Promise<void> {
    const validate: BoundEndpoint<Validation, 'static-config'> = await this.#bindMethod('validate');
    const apply: BoundEndpoint<ApplyResult, WriteError> = await this.#bindMethod('apply');
    const revisions: BoundEndpoint<readonly RevisionInfo[], 'static-config'> =
      await this.#bindMethod('revisions');
    const revision: BoundEndpoint<KeptFile, 'static-config' | 'unknown-revision'> =
      await this.#bindMethod('revision');
    const rollback: BoundEndpoint<ApplyResult, WriteError | 'unknown-revision'> =
      await this.#bindMethod('rollback');

    const config = new ConfigMethods(this.#ctx, control, () => this.#current(), resolved);
    this.#kit.onCall(validate, (args: Changeset, req) =>
      this.#byDeadline(req, config.validate(args)),
    );
    this.#kit.onCall(apply, (args: Changeset, req) => this.#byDeadline(req, config.apply(args)));
    this.#kit.onCall(revisions, () => config.revisions());
    this.#kit.onCall(revision, (args: { revision: number }) => config.revision(args.revision));
    this.#kit.onCall(rollback, (args: { revision: number; baseRevision: number }, req) =>
      this.#byDeadline(req, config.rollback(args.revision, args.baseRevision)),
    );
  }

  /** Binds the package methods of 03 §2.4. `staged` emits the reading. */
  async #bindPackageMethods({ running }: Packages, staged: () => void): Promise<void> {
    const inspect: BoundEndpoint<PackageReport, InspectError> =
      await this.#bindMethod('inspectPackage');
    const install: BoundEndpoint<PackageReport, InstallError> =
      await this.#bindMethod('installPackage');
    const remove: BoundEndpoint<StagedChanges, RemoveError> =
      await this.#bindMethod('removePackage');
    const enable: BoundEndpoint<void, SwitchError> = await this.#bindMethod('enablePackage');
    const disable: BoundEndpoint<void, SwitchError> = await this.#bindMethod('disablePackage');
    const discard: BoundEndpoint<void, DiscardError> = await this.#bindMethod('discardStaged');
    const rollback: BoundEndpoint<StagedChanges, RollbackPackagesError> =
      await this.#bindMethod('rollbackPackages');

    const methods = new PackageMethods({
      ...this.#deps,
      stateDir: this.#ctx.stateDir,
      snapshot: () => this.#current(),
      running,
      staged,
    });
    this.#kit.onCall(inspect, (args: PackageSourceArgs, req) =>
      this.#byDeadline(req, methods.inspect(toPackageSource(args))),
    );
    this.#kit.onCall(install, (args: PackageSourceArgs, req) =>
      this.#byDeadline(req, methods.install(toPackageSource(args))),
    );
    this.#kit.onCall(remove, (args: { name: string }, req) =>
      this.#byDeadline(req, methods.remove(args.name)),
    );
    this.#kit.onCall(enable, (args: { name: string }, req) =>
      this.#byDeadline(req, methods.switch('enable', args.name)),
    );
    this.#kit.onCall(disable, (args: { name: string }, req) =>
      this.#byDeadline(req, methods.switch('disable', args.name)),
    );
    this.#kit.onCall(discard, (_args, req) => this.#byDeadline(req, methods.discard()));
    this.#kit.onCall(rollback, (_args, req) => this.#byDeadline(req, methods.rollback()));
  }

  /** The answer of `call`, or `timeout` at the caller's deadline. The call itself goes on. */
  #byDeadline<T>(req: Request, call: Promise<T>): Promise<T | typeof TOO_LATE> {
    return withinDeadline<T | typeof TOO_LATE>(this.#ctx.clock, req.deadline, call, TOO_LATE);
  }

  /** The last snapshot `main` pushed. */
  #current(): ControlSnapshot {
    if (this.#snapshot === undefined) throw new Error('no snapshot yet');
    return this.#snapshot;
  }

  /** Binds the device `main.<name>`, a single method, at the tail `name`. */
  async #bindMethod<R, E extends string>(name: string): Promise<BoundEndpoint<R, E>> {
    // The arguments are typed by the handler, so the handle does not carry them.
    const type = await this.#kit.resolveDeviceKind<MainMethod<R, unknown, E>>(`main.${name}`);
    const handle = this.#kit.bindDevice(tail(name), type, { '@': {} }).fields['@'];
    if (handle === undefined) throw new Error(`tail ${name}: the field @ is not bound`);
    return handle;
  }

  async #describe(
    kind: string,
    id: string,
    req: Request,
    resolved: Packages['resolved'],
  ): Promise<Described> {
    const { plugins, clock, log } = this.#ctx;
    if (!plugins.has(kind, id)) {
      return {
        ok: false,
        kind: 'domain-error',
        domainErrorKind: 'unknown-plugin',
        detail: `there is no ${kind} plugin ${id}`,
      };
    }
    const described = plugins.describe(kind, id).then(
      (result): Described => {
        resolved(kind, id, { status: 'ok', label: result.meta.label });
        return { ok: true, result };
      },
      (error: unknown): Described => {
        log.warn('a plugin does not load', { kind, id, error: String(error) });
        const detail = `the ${kind} plugin ${id} does not load`;
        resolved(kind, id, { status: 'load-failed', detail: `${detail}: ${String(error)}` });
        return { ok: false, kind: 'domain-error', domainErrorKind: 'load-failed', detail };
      },
    );
    return withinDeadline<Described>(clock, req.deadline, described, TOO_LATE);
  }

  async #restart(control: MainControl, key: string, req: Request): Promise<Restarted> {
    const found = this.#snapshot?.instances.find((instance) => instance.key === key);
    // The driver cannot restart itself this way (03 §2.4).
    if (found === undefined || found.key === 'drivers.main') {
      return {
        ok: false,
        kind: 'domain-error',
        domainErrorKind: 'unknown-instance',
        detail: `there is no instance ${key} to restart`,
      };
    }
    const restarted = control
      .restart(found.key)
      .then((): Restarted => ({ ok: true, result: undefined }));
    return withinDeadline<Restarted>(this.#ctx.clock, req.deadline, restarted, TOO_LATE);
  }

  #reload(control: MainControl): Promise<CallOutcome<void, 'busy'>> {
    if (isReloading(this.#current().config)) {
      return Promise.resolve({
        ok: false,
        kind: 'domain-error',
        domainErrorKind: 'busy',
        detail: 'a reload is running',
      });
    }
    this.#unawaited('reload', control.reload());
    return Promise.resolve({ ok: true, result: undefined });
  }

  /** `reload` and `restartDaemon` answer before they run (03 §2.4). */
  #unawaited(method: string, run: Promise<void>): void {
    run.catch((error: unknown) => {
      this.#ctx.log.error(`${method} failed`, error);
    });
  }
}
