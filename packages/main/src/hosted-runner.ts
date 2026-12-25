// The `Runner` of the daemon: `main`'s side of one instance's thread or process (02 §8, 05 §12).
import { driverId, millis } from '@kapsle/module-sdk';
import type {
  Clock,
  InstanceKind,
  Logger,
  Millis,
  ModuleDescriptor,
  Value,
} from '@kapsle/module-sdk';

import type { LinkNet } from './link-net.js';
import { linkSocketPath } from './link-socket-path.js';
import type { LogSinks } from './log-sinks.js';
import type { Placement } from './placement.js';
import { runnerMessage, value, type HostMessage, type SpawnMessage } from './runner-messages.js';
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
  readonly handle: WorkerHandle;
  readonly clock: Clock;
  readonly sinks: Pick<LogSinks, 'log' | 'write'>;
  readonly net: LinkNet;
}

interface Call {
  resolve(): void;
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
  readonly #handle: WorkerHandle;
  readonly #clock: Clock;
  readonly #log: Logger;
  readonly #net: LinkNet;
  readonly #socket: string;
  readonly #calls = new Map<number, Call>();
  #seq = 0;
  #state: RunnerState = 'not-started';
  /** The thread or process is dead, or is being terminated: its `exit` is no news. */
  #gone = false;
  #shutdown: Shutdown | undefined;
  /** The end that `reportFatal` started. */
  #fatal: Promise<void> | undefined;

  constructor(options: HostedRunnerOptions<Config>) {
    const { spawn, placement, handle, sinks } = options;
    this.kind = spawn.kind;
    this.id = spawn.id;
    this.placement = placement;
    this.#descriptor = options.descriptor;
    this.#handle = handle;
    this.#clock = options.clock;
    this.#log = sinks.log;
    this.#net = options.net;
    this.#socket = linkSocketPath(spawn.runtimeDir, driverId(spawn.id));

    handle.onMessage((msg) => {
      this.#receive(msg, sinks);
    });
    handle.onError((error) => {
      this.#crashed(error);
    });
    handle.onExit((code) => {
      this.#crashed(new Error(`exit code ${String(code)}`));
    });
    handle.postMessage(value.parse(spawn));
  }

  get state(): RunnerState {
    return this.#state;
  }

  async configure(config: Config): Promise<void> {
    const body = this.#descriptor.config.codec.encode(config);
    await this.#call({ op: 'configure', seq: ++this.#seq, body }, 'not-started');
  }

  async start(): Promise<void> {
    if (this.#state === 'running') return;
    await this.#call({ op: 'start', seq: ++this.#seq }, 'running');
  }

  prepareReload(): Promise<void> {
    // TODO(#235): reload.
    return Promise.reject(new Error('NotImplemented: Runner.prepareReload'));
  }

  commitReload(): Promise<void> {
    // TODO(#235): reload.
    return Promise.reject(new Error('NotImplemented: Runner.commitReload'));
  }

  relink(): Promise<void> {
    // TODO(#235): reload.
    return Promise.reject(new Error('NotImplemented: Runner.relink'));
  }

  async stop(): Promise<void> {
    if (this.#state === 'stopping' || this.#state === 'stopped') return;
    this.#state = 'stopping';
    this.#rejectCalls('the runner is stopping');
    if (this.#fatal !== undefined) await this.#fatal;
    else if (!this.#gone) await this.#stopHost();
    this.#state = 'stopped';
  }

  /** Sends `configure` or `start` and awaits its result; `next` is the state after it. */
  async #call(message: Extract<HostMessage, { seq: number }>, next: RunnerState): Promise<void> {
    const { op, seq } = message;
    if (this.#isOver()) throw new Error(`${op}: the instance is gone`);
    const limit = new AbortController();
    const answer = new Promise<void>((resolve, reject) => {
      this.#calls.set(seq, { resolve, reject });
    });
    this.#after(CALL_LIMIT_MS, limit.signal, () => {
      this.#post({ op: 'unlink' });
      this.#calls.get(seq)?.reject(new Error(`${op}: no answer in time`));
    });
    this.#post(message);
    try {
      await answer;
    } catch (error) {
      // A stop or a loss has set the state already.
      if (!this.#isOver()) this.#state = 'failed';
      throw error;
    } finally {
      limit.abort();
      this.#calls.delete(seq);
    }
    this.#state = next;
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
    this.#freeSocket();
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
    if (!this.#isStopped()) this.#lost('crashed', error);
  }

  /** The end of an instance that nothing asked to stop (05 §12). Its links end with its host. */
  #lost(reason: 'crashed' | 'reported-fatal', error: Error): void {
    this.#freeSocket();
    if (!this.#isStopped()) this.#state = 'failed';
    this.#log.fatal(`instance lost (${reason})`, error, { instanceId: this.id });
    this.#rejectCalls(`instance lost (${reason}): ${error.message}`);
  }

  /** Only a driver listens: removes its socket file, for a respawn. */
  #freeSocket(): void {
    if (this.kind !== 'driver') return;
    this.#net.remove(this.#socket).catch((error: unknown) => {
      this.#log.error('socket not removed', error, { instanceId: this.id });
    });
  }

  #rejectCalls(why: string): void {
    for (const call of this.#calls.values()) call.reject(new Error(why));
  }

  #receive(msg: Value, sinks: Pick<LogSinks, 'write'>): void {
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
        sinks.write(
          { instanceId: this.id, placement: this.placement },
          { ...line, ...(err === undefined ? {} : { err }) },
        );
        break;
      }
      case 'result':
        if (message.error === undefined) this.#calls.get(message.seq)?.resolve();
        else this.#calls.get(message.seq)?.reject(new Error(message.error));
        break;
      case 'drained':
        this.#shutdown?.drained();
        break;
      case 'stopped':
        this.#shutdown?.end(message.error);
        break;
      case 'fatal':
        if (this.#isOver()) break;
        this.#fatal ??= this.#reportedFatal(message.detail);
        break;
    }
  }
}
