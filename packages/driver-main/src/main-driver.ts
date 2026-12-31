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

import type { Changeset } from './changeset.js';
import { ConfigMethods, isReloading, type Validation, type WriteError } from './config-methods.js';
import type { KeptFile } from './kept-file.js';
import type { MainConfig } from './main-config.js';
import type { MainMethod, MainReading } from './main-devices.js';
import { openPackages } from './open-packages.js';
import type { RevisionInfo } from './revision-info.js';
import { withinDeadline } from './within-deadline.js';

const TOO_LATE = { ok: false, kind: 'timeout', detail: 'not done by the deadline' } as const;

type Described = CallOutcome<PluginDescription, 'unknown-plugin' | 'load-failed'>;
type Restarted = CallOutcome<void, 'unknown-instance'>;

/** The `main` driver (03 §2): an adapter over `ctx.mainControl`. */
export class MainDriver implements ModuleInstance<MainConfig> {
  readonly #ctx: InstanceContext;
  readonly #kit: DriverKit;
  #control: MainControl | undefined;
  #snapshot: ControlSnapshot | undefined;
  #readings: readonly (() => void)[] = [];
  #drained = false;

  constructor(ctx: InstanceContext) {
    this.#ctx = ctx;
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
    this.#readings = [
      await this.#bindReading('config', (snapshot) => snapshot.config),
      await this.#bindReading('instances', (snapshot) => snapshot.instances),
    ];
    const packages = await openPackages({
      stateDir: this.#ctx.stateDir,
      snapshot: () => this.#current(),
    });
    await this.#bindReading('packages', () => packages.read());
    await this.#bindMethods(control);
    await this.#bindConfigMethods(control);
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
    return Promise.resolve();
  }

  drain(): Promise<void> {
    this.#drained = true;
    return Promise.resolve();
  }

  stop(): Promise<void> {
    return this.drain();
  }

  /** Binds the reading of 03 §2.3 at `name`; returns what emits its current value. */
  async #bindReading(
    name: string,
    pick: (snapshot: ControlSnapshot) => unknown,
  ): Promise<() => void> {
    const type = await this.#kit.resolveDeviceKind<MainReading<unknown>>(`main.${name}`);
    const handle = this.#kit.bindDevice(tail(name), type, { '@': {} }).fields['@'];
    if (handle === undefined) throw new Error(`tail ${name}: the field @ is not bound`);
    const current = (): unknown => {
      if (this.#snapshot === undefined) throw new Error(`no snapshot for ${name}`);
      return pick(this.#snapshot);
    };
    this.#kit.onGet(handle, current);
    return () => {
      handle.emit(current());
    };
  }

  /** Binds the methods of 03 §2.4. */
  async #bindMethods(control: MainControl): Promise<void> {
    const describe: BoundEndpoint<PluginDescription, 'unknown-plugin' | 'load-failed'> =
      await this.#bindMethod('describe');
    const restart: BoundEndpoint<void, 'unknown-instance'> = await this.#bindMethod('restart');
    const reload: BoundEndpoint<void, 'busy'> = await this.#bindMethod('reload');
    const restartDaemon: BoundEndpoint<void> = await this.#bindMethod('restartDaemon');

    this.#kit.onCall(describe, (args: { kind: string; id: string }, req) =>
      this.#describe(args.kind, args.id, req),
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
  async #bindConfigMethods(control: MainControl): Promise<void> {
    const validate: BoundEndpoint<Validation, 'static-config'> = await this.#bindMethod('validate');
    const apply: BoundEndpoint<ApplyResult, WriteError> = await this.#bindMethod('apply');
    const revisions: BoundEndpoint<readonly RevisionInfo[], 'static-config'> =
      await this.#bindMethod('revisions');
    const revision: BoundEndpoint<KeptFile, 'static-config' | 'unknown-revision'> =
      await this.#bindMethod('revision');
    const rollback: BoundEndpoint<ApplyResult, WriteError | 'unknown-revision'> =
      await this.#bindMethod('rollback');

    const config = new ConfigMethods(this.#ctx, control, () => this.#current());
    const byDeadline = <T>(req: Request, call: Promise<T>) =>
      withinDeadline<T | typeof TOO_LATE>(this.#ctx.clock, req.deadline, call, TOO_LATE);
    this.#kit.onCall(validate, (args: Changeset, req) => byDeadline(req, config.validate(args)));
    this.#kit.onCall(apply, (args: Changeset, req) => byDeadline(req, config.apply(args)));
    this.#kit.onCall(revisions, () => config.revisions());
    this.#kit.onCall(revision, (args: { revision: number }) => config.revision(args.revision));
    this.#kit.onCall(rollback, (args: { revision: number; baseRevision: number }, req) =>
      byDeadline(req, config.rollback(args.revision, args.baseRevision)),
    );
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

  async #describe(kind: string, id: string, req: Request): Promise<Described> {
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
      (result): Described => ({ ok: true, result }),
      (error: unknown): Described => {
        log.warn('a plugin does not load', { kind, id, error: String(error) });
        return {
          ok: false,
          kind: 'domain-error',
          domainErrorKind: 'load-failed',
          detail: `the ${kind} plugin ${id} does not load`,
        };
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
