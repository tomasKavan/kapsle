// The `Runner` of the daemon: `main`'s side of one instance's thread or process (02 §8, 05 §12).
import { driverId, millis } from '@kapsle/module-sdk';
import type {
  Clock,
  DriverId,
  InstanceKind,
  Logger,
  MainControl,
  Millis,
  ModuleDescriptor,
  Value,
} from '@kapsle/module-sdk';

import { encodeSnapshot } from './control-snapshot-schema.js';
import type { LinkNet } from './link-net.js';
import { linkSocketPath } from './link-socket-path.js';
import type { LogSinks } from './log-sinks.js';
import type { Placement } from './placement.js';
import {
  runnerMessage,
  value,
  type ControlCall,
  type HostMessage,
  type SpawnMessage,
} from './runner-messages.js';
import type { Runner, RunnerState } from './runner.js';
import type { WorkerHandle } from './worker-handle.js';

// 02 §8 and 05 §12.
const CALL_LIMIT_MS = millis(30_000);
const STOP_LIMIT_MS = millis(3_000);
const HALT_LIMIT_MS = millis(2_000);

export interface HostedRunnerOptions<Config> {
  readonly descriptor: ModuleDescriptor<Config>;
  readonly spawn: SpawnMessage;
  readonly placement: Placement;
  /** Starts a thread or process; a reload may need a second one. */
  readonly host: () => WorkerHandle;
  readonly clock: Clock;
  readonly sinks: Pick<LogSinks, 'log' | 'write'>;
  readonly net: LinkNet;
  /** Of the driver `main` only (02 §8). */
  readonly mainControl?: MainControl;
}

interface Call {
  /** `retire`: see `RunnerMessage`. */
  resolve(retire: boolean): void;
  reject(error: Error): void;
}

/** A wait for `stopped`; `error` says why the stop was not clean. */
interface Shutdown {
  drained(): void;
  end(error?: string): void;
}

export class HostedRunner<Config> implements Runner<Config> {
  readonly kind: InstanceKind;
  readonly id: string;
  readonly placement: Placement;
  readonly #descriptor: ModuleDescriptor<Config>;
  readonly #spawn: SpawnMessage;
  readonly #host: () => WorkerHandle;
  readonly #sinks: Pick<LogSinks, 'log' | 'write'>;
  #handle: WorkerHandle;
  #daemonLogFile: string | undefined;
  #privateLinks: readonly DriverId[] | undefined;
  readonly #clock: Clock;
  readonly #log: Logger;
  readonly #net: LinkNet;
  readonly #socket: string;
  readonly #calls = new Map<number, Call>();
  #seq = 0;
  #state: RunnerState = 'not-started';
  #lastError: string | undefined;
  readonly #listeners: (() => void)[] = [];
  readonly #control: MainControl | undefined;
  /** The thread or process is dead, or is being terminated: its `exit` is no news. */
  #gone = false;
  #shutdown: Shutdown | undefined;
  /** The end that `reportFatal` started. */
  #fatal: Promise<void> | undefined;
  /** The stop of a `prepareReload` of an instance with no `reload`, while it runs. */
  #retiring: Promise<void> | undefined;
  /** Set by that stop: `commitReload` starts a fresh instance. */
  #retired = false;

  constructor(options: HostedRunnerOptions<Config>) {
    const { spawn, placement, sinks } = options;
    this.kind = spawn.kind;
    this.id = spawn.id;
    this.placement = placement;
    this.#descriptor = options.descriptor;
    this.#spawn = spawn;
    this.#host = options.host;
    this.#sinks = sinks;
    this.#clock = options.clock;
    this.#log = sinks.log;
    this.#net = options.net;
    this.#socket = linkSocketPath(spawn.runtimeDir, driverId(spawn.id));
    this.#control = options.mainControl;
    this.#handle = this.#attach(spawn.links);
    this.#control?.onChange((snapshot) => {
      if (!this.#isOver()) this.#postSnapshot(snapshot);
    });
  }

  get state(): RunnerState {
    return this.#state;
  }

  get lastError(): string | undefined {
    return this.#lastError;
  }

  get pid(): number | undefined {
    return this.#gone ? undefined : this.#handle.pid;
  }

  get threadId(): number | undefined {
    return this.#gone ? undefined : this.#handle.threadId;
  }

  onStateChange(cb: () => void): void {
    this.#listeners.push(cb);
  }

  async configure(config: Config): Promise<void> {
    const body = this.#descriptor.config.codec.encode(config);
    await this.#call({ op: 'configure', seq: ++this.#seq, body }, 'not-started');
  }

  async start(): Promise<void> {
    if (this.#state === 'running') return;
    await this.#call({ op: 'start', seq: ++this.#seq }, 'running');
  }

  async prepareReload(config: Config, links: readonly DriverId[]): Promise<void> {
    const body = this.#descriptor.config.codec.encode(config);
    const retire = await this.#call({
      op: 'prepareReload',
      seq: ++this.#seq,
      body,
      links: [...links],
    });
    if (!retire || this.#isOver()) return;
    this.#retiring = this.#retire();
    await this.#retiring;
  }

  async commitReload(config: Config, links: readonly DriverId[]): Promise<void> {
    if (!this.#retired) {
      const body = this.#descriptor.config.codec.encode(config);
      await this.#call({ op: 'reload', seq: ++this.#seq, body, links: [...links] });
      return;
    }
    if (this.#isStopped()) throw new Error('reload: the instance is gone');
    this.#retired = false;
    this.#gone = false;
    this.#handle = this.#attach(links);
    await this.configure(config);
    await this.start();
  }

  async relink(links: readonly DriverId[], phase: 'prepare' | 'commit'): Promise<void> {
    await this.#call({ op: 'relink', seq: ++this.#seq, links: [...links], phase });
  }

  setDaemonLogFile(path: string | undefined): void {
    this.#daemonLogFile = path;
    if (!this.#isOver()) this.#postDaemonLogFile();
  }

  setPrivateLinks(drivers: readonly DriverId[]): void {
    this.#privateLinks = [...drivers];
    if (!this.#isOver()) this.#postPrivateLinks();
  }

  async stop(): Promise<void> {
    if (this.#state === 'stopping' || this.#state === 'stopped') return;
    this.#enter('stopping');
    this.#rejectCalls('the runner is stopping');
    if (this.#fatal !== undefined) await this.#fatal;
    else if (this.#retiring !== undefined) await this.#retiring;
    else if (!this.#gone) await this.#stopHost();
    this.#enter('stopped');
  }

  /** `lastError` is kept for `failed` only; the listeners hear of a change of either. */
  #enter(state: RunnerState, lastError?: string): void {
    if (state === this.#state && lastError === this.#lastError) return;
    this.#state = state;
    this.#lastError = lastError;
    for (const listener of this.#listeners) listener();
  }

  #postSnapshot(snapshot: ReturnType<MainControl['snapshot']>, handle = this.#handle): void {
    handle.postMessage({ op: 'control', snapshot: encodeSnapshot(snapshot) });
  }

  /** Makes a call of `ctx.mainControl` and answers the thread or process that asked. */
  async #serve(control: MainControl, call: ControlCall, handle: WorkerHandle): Promise<void> {
    let error: string | undefined;
    let result: Value | undefined;
    try {
      if (call.method === 'restart') await control.restart(call.key);
      else if (call.method === 'validate') {
        result = value.parse(await control.validate(call.candidate));
      } else if (call.method === 'apply') {
        result = value.parse(await control.apply(call.candidate, call.baseRevision));
      } else await control[call.method]();
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.message : String(thrown);
    }
    handle.postMessage({
      op: 'controlResult',
      id: call.id,
      ...(error === undefined ? {} : { error }),
      ...(result === undefined ? {} : { result }),
    });
  }

  /** Starts a thread or process, listens to it and sends it the spawn message. */
  #attach(links: readonly string[]): WorkerHandle {
    const handle = this.#host();
    // A former host may still report its end.
    const current = (): boolean => handle === this.#handle;
    handle.onMessage((msg) => {
      this.#receive(msg, handle);
    });
    handle.onError((error) => {
      if (current()) this.#crashed(error);
    });
    handle.onExit((code) => {
      if (current()) this.#crashed(new Error(`exit code ${String(code)}`));
    });
    handle.postMessage(value.parse({ ...this.#spawn, links: [...links] }));
    if (this.#daemonLogFile !== undefined) this.#postDaemonLogFile(handle);
    if (this.#privateLinks !== undefined) this.#postPrivateLinks(handle);
    if (this.#control !== undefined) this.#postSnapshot(this.#control.snapshot(), handle);
    return handle;
  }

  #postDaemonLogFile(handle = this.#handle): void {
    const path = this.#daemonLogFile;
    handle.postMessage({ op: 'daemonLogFile', ...(path === undefined ? {} : { path }) });
  }

  #postPrivateLinks(handle = this.#handle): void {
    handle.postMessage({ op: 'privateLinks', links: [...(this.#privateLinks ?? [])] });
  }

  /** Stops the instance for good, as `stop` does, but leaves the runner to start another. */
  async #retire(): Promise<void> {
    await this.#stopHost();
    this.#retiring = undefined;
    if (this.#isStopped()) return;
    this.#retired = true;
    this.#enter('not-started');
  }

  /**
   * Sends a call and awaits its result; `next` is the state after it, absent: no change. Returns
   * whether the answer asks to retire the instance.
   */
  async #call(
    message: Extract<HostMessage, { seq: number }>,
    next?: RunnerState,
  ): Promise<boolean> {
    const { op, seq } = message;
    if (this.#isOver()) throw new Error(`${op}: the instance is gone`);
    const limit = new AbortController();
    const answer = new Promise<boolean>((resolve, reject) => {
      this.#calls.set(seq, { resolve, reject });
    });
    this.#after(CALL_LIMIT_MS, limit.signal, () => {
      this.#post({ op: 'unlink' });
      this.#calls.get(seq)?.reject(new Error(`${op}: no answer in time`));
    });
    this.#post(message);
    let retire: boolean;
    try {
      retire = await answer;
    } catch (error) {
      // A stop or a loss has set the state already.
      if (!this.#isOver()) {
        const reason = error instanceof Error ? error.message : String(error);
        this.#enter('failed', reason.startsWith(`${op}: `) ? reason : `${op}: ${reason}`);
      }
      throw error;
    } finally {
      limit.abort();
      this.#calls.delete(seq);
    }
    if (next !== undefined) this.#enter(next);
    return retire;
  }

  /** Whether a stop has begun. A call, so the compiler asks again after an `await`. */
  #isStopped(): boolean {
    return this.#state === 'stopping' || this.#state === 'stopped';
  }

  /** Whether no call can reach the instance any more. */
  #isOver(): boolean {
    return this.#gone || this.#isStopped();
  }

  #post(message: HostMessage): void {
    this.#handle.postMessage(message);
  }

  #after(ms: Millis, signal: AbortSignal, run: () => void): void {
    this.#clock.sleep(ms, signal).then(run, (reason: unknown) => {
      if (!signal.aborted) this.#log.error('timer failed', reason, { instanceId: this.id });
    });
  }

  /** Posts `op` and waits for `stopped`, each step of it for `limit`. Returns why it failed. */
  #shutDown(op: 'stop' | 'halt', limit: Millis): Promise<string | undefined> {
    return new Promise((resolve) => {
      let timer = new AbortController();
      const end = (error?: string): void => {
        timer.abort();
        this.#shutdown = undefined;
        resolve(error);
      };
      const arm = (): void => {
        timer.abort();
        timer = new AbortController();
        this.#after(limit, timer.signal, () => {
          end(`no answer in ${String(limit)} ms`);
        });
      };
      this.#shutdown = { drained: arm, end };
      arm();
      this.#post({ op });
    });
  }

  async #stopHost(): Promise<void> {
    const error = await this.#shutDown('stop', STOP_LIMIT_MS);
    this.#gone = true;
    await this.#handle.terminate();
    if (error === undefined) return;
    // The stop was asked for and nothing retries it (02 §8).
    this.#log.warn('instance did not stop cleanly', { instanceId: this.id, reason: error });
    // Before a fresh instance of a reload listens there.
    await this.#freeSocket();
  }

  async #reportedFatal(detail: string): Promise<void> {
    this.#rejectCalls(`fatal: ${detail}`);
    // Best effort: the instance is lost whatever its `stop` does.
    await this.#shutDown('halt', HALT_LIMIT_MS);
    if (this.#gone) return;
    this.#gone = true;
    await this.#handle.terminate();
    this.#lost('reported-fatal', new Error(detail));
  }

  #crashed(error: Error): void {
    if (this.#gone) return;
    this.#gone = true;
    this.#shutdown?.end(error.message);
    // A stop in progress ends as `stopped`, and reports this itself.
    if (!this.#isStopped() && this.#retiring === undefined) this.#lost('crashed', error);
  }

  /** The end of an instance that nothing asked to stop (05 §12). Its links end with its host. */
  #lost(reason: 'crashed' | 'reported-fatal', error: Error): void {
    void this.#freeSocket();
    if (!this.#isStopped()) this.#enter('failed', `instance lost (${reason}): ${error.message}`);
    this.#log.fatal(`instance lost (${reason})`, error, { instanceId: this.id });
    this.#rejectCalls(`instance lost (${reason}): ${error.message}`);
  }

  /** Only a driver listens: removes its socket file, for a respawn. */
  async #freeSocket(): Promise<void> {
    if (this.kind !== 'driver') return;
    await this.#net.remove(this.#socket).catch((error: unknown) => {
      this.#log.error('socket not removed', error, { instanceId: this.id });
    });
  }

  #rejectCalls(why: string): void {
    for (const call of this.#calls.values()) call.reject(new Error(why));
  }

  #receive(msg: Value, handle: WorkerHandle): void {
    const parsed = runnerMessage.safeParse(msg);
    // Module code can post on the channel too.
    if (!parsed.success) {
      this.#log.warn('unknown message of an instance', { instanceId: this.id });
      return;
    }
    const message = parsed.data;
    switch (message.op) {
      case 'log': {
        const { err, ...line } = message.message;
        this.#sinks.write(
          { instanceId: this.id, placement: this.placement },
          { ...line, ...(err === undefined ? {} : { err }) },
        );
        break;
      }
      case 'result':
        if (message.error === undefined) {
          this.#calls.get(message.seq)?.resolve(message.retire === true);
        } else this.#calls.get(message.seq)?.reject(new Error(message.error));
        break;
      case 'controlCall':
        // Only the `main` driver has a `mainControl` to call.
        if (this.#control === undefined) {
          this.#log.warn('unknown message of an instance', { instanceId: this.id });
        } else void this.#serve(this.#control, message, handle);
        break;
      case 'drained':
        this.#shutdown?.drained();
        break;
      case 'stopped':
        this.#shutdown?.end(message.error);
        break;
      case 'fatal':
        // An instance that is being stopped is lost anyway.
        if (this.#isOver() || this.#retiring !== undefined) break;
        this.#fatal ??= this.#reportedFatal(message.detail);
        break;
    }
  }
}
