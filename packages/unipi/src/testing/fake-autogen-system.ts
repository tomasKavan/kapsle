import type { AutogenSystem, CommandResult } from '../autogen-system.js';

export interface FakeFile {
  readonly content: string;
  readonly owner: string;
  readonly group: string;
  readonly mode: number;
}

/** A call that changes something or starts a program, in the order it was made. */
export type FakeCall =
  | { readonly op: 'writeFile'; readonly path: string }
  | {
      readonly op: 'setOwner';
      readonly path: string;
      readonly owner: string;
      readonly group: string;
    }
  | { readonly op: 'setMode'; readonly path: string; readonly mode: number }
  | { readonly op: 'rename'; readonly from: string; readonly to: string }
  | { readonly op: 'remove'; readonly path: string }
  | { readonly op: 'run'; readonly command: string; readonly args: readonly string[] };

export interface FakeAutogenOptions {
  /** Path to content. These files are there before the run, as `root:root` `0644`. */
  readonly files?: Readonly<Record<string, string>>;
  /** The programs there are, by name or path. Any other is `not-found`. */
  readonly commands?: Readonly<Record<string, (args: readonly string[]) => CommandResult>>;
  readonly now?: Date;
  /** `true` makes this call reject, and it changes nothing. */
  readonly fails?: (call: FakeCall) => boolean;
}

/** `AutogenSystem` in memory. */
export class FakeAutogenSystem implements AutogenSystem {
  readonly files: Map<string, FakeFile> = new Map();
  readonly calls: FakeCall[] = [];
  readonly reports: string[] = [];
  readonly #options: FakeAutogenOptions;

  constructor(options: FakeAutogenOptions = {}) {
    this.#options = options;
    for (const [path, content] of Object.entries(options.files ?? {})) {
      this.files.set(path, { content, owner: 'root', group: 'root', mode: 0o644 });
    }
  }

  readFile(path: string): Promise<string | undefined> {
    return Promise.resolve(this.files.get(path)?.content);
  }

  exists(path: string): Promise<boolean> {
    return Promise.resolve(this.files.has(path));
  }

  writeFile(path: string, content: string): Promise<void> {
    return this.#do({ op: 'writeFile', path }, () => {
      this.files.set(path, { content, owner: 'root', group: 'root', mode: 0o600 });
    });
  }

  setOwner(path: string, owner: string, group: string): Promise<void> {
    return this.#do({ op: 'setOwner', path, owner, group }, () => {
      this.files.set(path, { ...this.#file(path), owner, group });
    });
  }

  setMode(path: string, mode: number): Promise<void> {
    return this.#do({ op: 'setMode', path, mode }, () => {
      this.files.set(path, { ...this.#file(path), mode });
    });
  }

  rename(from: string, to: string): Promise<void> {
    return this.#do({ op: 'rename', from, to }, () => {
      this.files.set(to, this.#file(from));
      this.files.delete(from);
    });
  }

  remove(path: string): Promise<void> {
    return this.#do({ op: 'remove', path }, () => {
      this.files.delete(path);
    });
  }

  async run(command: string, args: readonly string[]): Promise<CommandResult> {
    await this.#do({ op: 'run', command, args }, () => undefined);
    return (
      this.#options.commands?.[command]?.(args) ?? {
        ok: false,
        kind: 'not-found',
        message: `${command}: not found`,
      }
    );
  }

  now(): Date {
    return this.#options.now ?? new Date('2026-09-24T10:03:00Z');
  }

  report(line: string): void {
    this.reports.push(line);
  }

  #file(path: string): FakeFile {
    const file = this.files.get(path);
    if (file === undefined) throw new Error(`no such file: ${path}`);
    return file;
  }

  #do(call: FakeCall, apply: () => void): Promise<void> {
    this.calls.push(call);
    if (this.#options.fails?.(call) === true) {
      return Promise.reject(new Error(`fake failure: ${call.op}`));
    }
    return new Promise((resolve) => {
      apply();
      resolve();
    });
  }
}
